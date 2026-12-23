import { isLiveTurn, MAINTAIN_MAX_QUESTION, MAINTAIN_MODELS, type MaintainStatus } from '@forgestead/agent-core/api/maintain.ts';
import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';

import { ago } from '../format.ts';
import { Close, Plus, Send, Tool } from '../icons.tsx';
import { MaintainStatusBar } from './MaintainStatusBar.tsx';
import { MaintainTurn } from './MaintainTurn.tsx';
import { MaintainWelcome } from './MaintainWelcome.tsx';
import { type Maintain, useMaintain } from './store.ts';
import { useMaintainThread } from './use-thread.ts';

/**
 * 플랫폼 관리 창: 플랫폼 소스 저장소에서 도는 Claude 세션과의 대화(버그 확인, 수정, 빌드, 커밋).
 * 푸시와 재시작은 세션이 아니라 창 아래 단추가 한다. 내용은 실시간 알림으로 바뀐다. 창이 떠 있으면 토스트가 가려지므로 안내는
 * 창 안의 한 줄로 보인다.
 */
const RESTART_WAIT_MS = 120_000;

interface Note {
  readonly text: string;
  readonly kind: '' | 'ok' | 'warn' | 'err';
}

const cut = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 42 ? `${t.slice(0, 42)}…` : t;
};

export function MaintainDialog({ maintain }: { readonly maintain: Maintain }) {
  const { open } = useMaintain(maintain);
  const dialog = useRef<HTMLDialogElement>(null);
  const downOn = useRef<EventTarget | null>(null);
  useEffect(() => {
    const d = dialog.current;
    if (d !== null && open !== d.open) {
      if (open) {
        d.showModal();
        // 브라우저는 첫 칸(대화 고르기)에 초점을 준다. 바로 적을 수 있게 입력 칸으로 옮긴다
        d.querySelector('textarea')?.focus();
      } else {
        d.close();
      }
    }
  }, [open]);
  return (
    <dialog
      ref={dialog}
      className="maint"
      aria-label="플랫폼 관리"
      onClose={(e) => e.target === dialog.current && maintain.close()}
      onMouseDown={(e) => {
        downOn.current = e.target;
      }}
      onClick={(e) => {
        // 바깥(배경)을 눌렀을 때만 닫는다. 안에서 글을 끌어 고르다 밖에서 놓은 경우는 뺀다
        if (e.target === dialog.current && downOn.current === dialog.current) {
          maintain.close();
        }
      }}
    >
      {open ? <Conversation maintain={maintain} /> : null}
    </dialog>
  );
}

function Conversation({ maintain }: { readonly maintain: Maintain }) {
  const { host } = maintain;
  const { info } = useMaintain(maintain);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [model, setModel] = useState(() => host.read('model') ?? '');
  const [status, setStatus] = useState<MaintainStatus | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [sending, setSending] = useState(false);
  /** 재시작을 부른 뒤 새 프로세스를 기다리는 중이면 앞 프로세스를 띄운 시각. */
  const [restarting, setRestarting] = useState<number | null>(null);
  const fail = useCallback(
    (what: string, e: unknown) => setNote({ text: `${what}: ${e instanceof Error ? e.message : String(e)}`, kind: 'err' }),
    [],
  );
  const { id, thread, select } = useMaintainThread(host, (e) => fail('대화를 불러오지 못했습니다', e));
  const live = isLiveTurn(thread?.turns.at(-1));
  const threads = info?.enabled === true ? info.threads : [];

  const pick = useCallback(
    (next: number | null) => {
      select(next);
      host.write('thread', next === null ? null : String(next));
    },
    [host, select],
  );

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await host.api.status());
    } catch {
      // 창을 다시 보거나 요청이 끝날 때 다시 읽는다
    }
  }, [host]);

  // 열 때: 처리 중인 대화, 없으면 마지막으로 본 대화를 고른다
  useEffect(() => {
    input.current?.focus();
    void maintain.refresh().then((fresh) => {
      if (fresh?.enabled === true) {
        const last = fresh.runningThread ?? Number(host.read('thread'));
        pick(fresh.threads.some((t) => t.id === last) ? last : null);
      }
    });
  }, [maintain, host, pick]);

  // 저장소 상태: 열 때, 요청이 시작하거나 끝날 때, 창으로 돌아왔을 때(편집기에서 고쳤을 수 있다)
  useEffect(() => {
    void loadStatus();
    const onFocus = () => void loadStatus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [live, loadStatus]);

  // 맨 아래를 보고 있었으면 새 내용을 따라 내려간다
  const atBottom = useRef(true);
  useEffect(() => {
    if (atBottom.current && body.current !== null) {
      body.current.scrollTop = body.current.scrollHeight;
    }
  }, [thread]);

  // 재시작: 실시간 연결이 다시 붙었을 때 새 프로세스면 화면을 새로 연다
  useEffect(() => {
    if (restarting === null) {
      return;
    }
    const stop = host.listen({
      reconnect: () =>
        void host.api.startedAt().then(
          (startedAt) => {
            if (startedAt !== restarting) {
              host.write('reopen', '1');
              location.reload();
            }
          },
          () => {},
        ),
    });
    const timer = setTimeout(() => {
      setRestarting(null);
      setNote({ text: '2분이 지나도 다시 연결되지 않습니다. 홈 폴더의 logs/를 확인하세요.', kind: 'err' });
    }, RESTART_WAIT_MS);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [host, restarting]);

  const send = async () => {
    const question = text.trim();
    if (question === '' || sending) {
      return;
    }
    if (live) {
      setNote({ text: '앞선 요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 보내세요.', kind: 'warn' });
      return;
    }
    setSending(true);
    try {
      const turn = await host.api.submit({ question, threadId: id, model: model === '' ? null : model });
      setText('');
      setNote(null);
      atBottom.current = true;
      if (id === null) {
        pick(turn.threadId);
      }
    } catch (e) {
      fail('요청을 보내지 못했습니다', e);
    } finally {
      setSending(false);
    }
  };

  const abort = async (turnId: number) => {
    const yes = await host.confirm({
      title: '진행 중인 작업을 중단할까요?',
      body: '그때까지 변경한 내용은 저장소에 그대로 남습니다.',
      ok: '중단',
      danger: true,
    });
    if (yes) {
      try {
        const r = await host.api.abort(turnId);
        setNote({ text: r.result, kind: r.ok ? '' : 'err' });
      } catch (e) {
        fail('중단하지 못했습니다', e);
      }
    }
  };

  const push = async () => {
    if (status?.enabled !== true) {
      return;
    }
    const yes = await host.confirm({
      title: `${status.branch} 브랜치를 origin에 올릴까요?`,
      body: status.unpushed.length === 0 ? '아직 원격에 없는 브랜치를 올립니다.' : status.unpushed.join('\n'),
      ok: '푸시',
      danger: false,
    });
    if (yes) {
      setNote({ text: '올리는 중…', kind: '' });
      try {
        const r = await host.api.push();
        setNote({ text: r.result, kind: r.ok ? 'ok' : 'err' });
      } catch (e) {
        fail('올리지 못했습니다', e);
      }
      void loadStatus();
    }
  };

  const restart = async () => {
    const yes = await host.confirm({
      title: '바뀐 버전으로 플랫폼을 재시작할까요?',
      body: '화면이 잠깐 끊겼다가 자동으로 다시 열립니다.',
      ok: '재시작',
      danger: false,
    });
    if (yes) {
      try {
        const startedAt = await host.api.startedAt();
        const r = await host.api.restart();
        if (r.ok) {
          setRestarting(startedAt);
          setNote({ text: '재시작하는 중입니다. 다시 연결되면 화면을 새로 엽니다.', kind: '' });
        } else {
          setNote({ text: r.result, kind: 'err' });
        }
      } catch (e) {
        fail('재시작하지 못했습니다', e);
      }
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <>
      <div className="mhead">
        <span className="mic">
          <Tool />
        </span>
        <b>플랫폼 관리</b>
        <select
          className="in mthread"
          aria-label="대화 선택"
          value={String(id ?? '')}
          onChange={(e) => pick(Number(e.target.value) || null)}
        >
          <option value="">새 대화</option>
          {threads.map((t) => (
            <option key={t.id} value={String(t.id)}>
              {t.state === 'RUNNING' || t.state === 'NEW' ? '● ' : ''}
              {cut(t.title)} · {ago(t.updatedAt)}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn sm"
          title="새 대화(새 Claude 세션)"
          onClick={() => {
            pick(null);
            input.current?.focus();
          }}
        >
          <Plus />
          <span className="ml">새 대화</span>
        </button>
        <span className="sp" />
        <select
          className="in"
          aria-label="이 요청에 쓸 모델"
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            host.write('model', e.target.value === '' ? null : e.target.value);
          }}
        >
          <option value="">{(info?.enabled === true ? info.defaultModel : null) ?? 'Claude Code 기본'}</option>
          {MAINTAIN_MODELS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="icon-btn"
          aria-label="창 닫기"
          title="닫기 (Esc). 닫아도 작업은 계속됩니다"
          onClick={() => maintain.close()}
        >
          <Close />
        </button>
      </div>
      <div
        className="mbody"
        ref={body}
        onScroll={(e) => {
          const b = e.currentTarget;
          atBottom.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
        }}
      >
        {id === null ? (
          <MaintainWelcome
            onHint={(hint) => {
              setText(hint);
              input.current?.focus();
            }}
          />
        ) : null}
        {thread?.turns.map((t) => (
          <MaintainTurn key={t.id} turn={t} activity={thread.activity} onAbort={(turnId) => void abort(turnId)} />
        ))}
      </div>
      {note === null ? null : (
        <div className={`mnote ${note.kind}`} role={note.kind === 'err' ? 'alert' : 'status'}>
          {note.text}
        </div>
      )}
      <MaintainStatusBar
        status={status}
        locked={live || restarting !== null || (status?.enabled === true && status.busy)}
        onPush={() => void push()}
        onRestart={() => void restart()}
      />
      <div className="minput">
        <textarea
          className="in"
          rows={2}
          ref={input}
          value={text}
          maxLength={MAINTAIN_MAX_QUESTION}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          aria-label="플랫폼에 할 요청"
          placeholder="플랫폼에 대해 물어보거나 수정할 것을 입력하세요 (Enter 보내기, Shift+Enter 줄바꿈)"
        />
        <button
          type="button"
          className="btn primary"
          aria-label="보내기"
          title="보내기 (Enter)"
          disabled={live || sending || restarting !== null || text.trim() === ''}
          onClick={() => void send()}
        >
          <Send />
        </button>
      </div>
    </>
  );
}
