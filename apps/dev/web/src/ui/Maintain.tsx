import type { MaintainStatus, MaintainThread } from '@api/maintain.ts';
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { api, errorText } from '../lib/api.ts';
import { useEvery, useNow } from '../lib/awake.tsx';
import { ago } from '../lib/format.ts';
import { notices } from '../lib/notices.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { Plus, Refresh, Send, Tool, X } from './icons.tsx';
import { maintainDialog, useMaintain } from './maintain-store.ts';
import { type Conversation, EMPTY, isLive, mergeThread } from './maintain-thread.ts';
import { MaintainEmpty } from './MaintainEmpty.tsx';
import { MaintainHead } from './MaintainHead.tsx';
import { RepoLine } from './MaintainRepo.tsx';
import { TurnView } from './MaintainTurn.tsx';

const TICK_MS = 2000;

interface Note {
  readonly m: string;
  readonly k: string;
}

export function Maintain() {
  const { open, info } = useMaintain();
  const dlg = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const downOn = useRef<EventTarget | null>(null);
  const [conv, setConv] = useState<Conversation>(EMPTY);
  const convRef = useRef(conv);
  convRef.current = conv;
  const [status, setStatus] = useState<MaintainStatus | null>(null);
  const [note, setNoteState] = useState<Note | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [sending, setSending] = useState(false);
  const [model, setModel] = useState(() => readText(KEYS.maintModel) ?? '');
  const tick = useRef(0);
  const live = isLive(conv.turns.at(-1));
  const now = useNow(1000, open && live);

  const setNote = useCallback((m: string | null, k = '') => {
    clearTimeout(noteTimer.current);
    setNoteState(m === null ? null : { m, k });
    if (m !== null) {
      noteTimer.current = setTimeout(() => setNoteState(null), k === 'err' ? 15000 : 7000);
      notices.add(m, k);
    }
  }, []);

  const stickToBottom = () => {
    const b = body.current;
    if (b !== null) {
      requestAnimationFrame(() => {
        b.scrollTop = b.scrollHeight;
      });
    }
  };

  const loadStatus = useCallback(async () => {
    try {
      setStatus(await api.maintain.status());
    } catch {
      // 다음 조회에서 다시
    }
  }, []);

  const loadThread = useCallback(
    async (inc: boolean) => {
      const id = convRef.current.thread;
      if (id === null) {
        return;
      }
      let d: MaintainThread | null;
      try {
        d = await api.maintain.thread(id, inc ? convRef.current.lastEv : 0);
      } catch {
        return;
      }
      if (d === null || convRef.current.thread !== id) {
        return; // 그 사이 다른 대화로 옮겼다
      }
      const wasLive = isLive(convRef.current.turns.at(-1));
      const next = mergeThread(convRef.current, d, inc);
      convRef.current = next;
      setConv(next);
      if (wasLive && !isLive(next.turns.at(-1))) {
        // 방금 끝났다: 저장소 상태·버튼 갱신
        void loadStatus();
        void maintainDialog.refresh();
      }
    },
    [loadStatus],
  );

  const select = useCallback(
    (id: number | null) => {
      const next = { ...EMPTY, thread: id };
      convRef.current = next;
      setConv(next);
      writeText(KEYS.maintThread, id === null ? null : String(id));
      if (id !== null) {
        void loadThread(false).then(stickToBottom);
      }
    },
    [loadThread],
  );

  // 열기: 실행 중인 대화(없으면 마지막으로 본 대화)를 고르고 저장소 상태를 읽는다
  useEffect(() => {
    const d = dlg.current;
    if (!open || d === null || d.open) {
      return;
    }
    d.showModal();
    tick.current = 0;
    void (async () => {
      const fresh = (await maintainDialog.refresh()) ?? info;
      const threads = fresh?.enabled === true ? fresh.threads : [];
      const want = (fresh?.enabled === true ? fresh.runningThread : null) ?? (Number(readText(KEYS.maintThread)) || null);
      select(threads.some((t) => t.id === want) ? want : null);
      void loadStatus();
    })();
    input.current?.focus();
  }, [open, info, select, loadStatus]);

  useEffect(() => {
    if (!open && dlg.current?.open === true) {
      dlg.current.close();
    }
  }, [open]);

  // 열려 있는 동안: 진행 중이면 2초마다 활동 로그, 10초마다 저장소 상태(끝났으면 대화 목록도)
  useEvery(
    () => {
      tick.current++;
      if (isLive(convRef.current.turns.at(-1))) {
        void loadThread(true);
      }
      if (tick.current % 5 === 0) {
        void loadStatus();
        if (!isLive(convRef.current.turns.at(-1))) {
          void maintainDialog.refresh();
        }
      }
    },
    TICK_MS,
    open,
  );

  // 새 내용이 오면 맨 아래를 보고 있던 경우에만 따라 내려간다
  const wasAtBottom = useRef(true);
  const onScroll = () => {
    const b = body.current;
    if (b !== null) {
      wasAtBottom.current = b.scrollHeight - b.scrollTop - b.clientHeight < 80;
    }
  };
  useEffect(() => {
    if (wasAtBottom.current) {
      stickToBottom();
    }
  }, [conv]);

  const send = async () => {
    const q = input.current?.value.trim() ?? '';
    if (q === '' || sending) {
      return;
    }
    if (live) {
      setNote('앞선 요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 보내세요.', 'warn');
      return;
    }
    setSending(true);
    try {
      const r = await api.maintain.submit(q, conv.thread, model);
      if (!r.ok) {
        setNote(r.result || '요청을 보내지 못했습니다.', 'err');
        return;
      }
      if (input.current !== null) {
        input.current.value = '';
      }
      setNote(null);
      const next = { ...EMPTY, thread: r.threadId };
      convRef.current = next;
      setConv(next);
      writeText(KEYS.maintThread, String(r.threadId));
      await loadThread(false);
      stickToBottom();
      void maintainDialog.refresh();
    } catch (e) {
      setNote(`요청을 보내지 못했습니다: ${errorText(e)}`, 'err');
    } finally {
      setSending(false);
    }
  };

  const abort = async (id: number) => {
    if (!confirm('진행 중인 작업을 중단할까요?\n그때까지 변경한 내용은 저장소에 그대로 남습니다.')) {
      return;
    }
    try {
      const r = await api.maintain.abort(id);
      setNote(r.result, r.ok ? '' : 'err');
    } catch {
      setNote('중단 요청 실패', 'err');
    }
    void loadThread(true);
  };

  const s = status?.enabled === true ? status : null;

  const push = async () => {
    const st = s ?? { branch: '', ahead: 0, unpushed: [] };
    const list = st.unpushed ?? [];
    if (
      !confirm(
        `${st.branch} 브랜치${st.ahead ? `의 커밋 ${st.ahead}건` : ''}을 origin에 올릴까요?${list.length ? `\n\n${list.join('\n')}` : ''}`,
      )
    ) {
      return;
    }
    setNote('올리는 중…');
    try {
      const r = await api.maintain.push();
      setNote(r.result, r.ok ? 'ok' : 'err');
    } catch {
      setNote('푸시 요청 실패', 'err');
    }
    void loadStatus();
  };

  const restart = async () => {
    if (!confirm('새로 빌드된 버전으로 플랫폼을 재시작할까요?\n10초쯤 화면이 끊겼다가 자동으로 다시 열립니다.')) {
      return;
    }
    let r;
    try {
      r = await api.restart();
    } catch {
      setNote('재시작 요청 실패', 'err');
      return;
    }
    if (!r.ok) {
      setNote(r.result, 'err');
      return;
    }
    setNote('재시작하는 중… 다시 연결되면 화면을 새로 엽니다.');
    let down = false;
    for (let i = 0; i < 80; i++) {
      await new Promise((ok) => setTimeout(ok, 1500));
      try {
        const st = await api.status();
        if (down || st.uptimeSec < 40) {
          writeText(KEYS.maintReopen, '1', 'session');
          location.reload();
          return;
        }
      } catch {
        down = true;
      }
    }
    setNote('2분이 지나도 다시 연결되지 않습니다. logs/dev-agent.log를 확인하세요.', 'err');
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const busy = live || s?.busy === true;
  const log = useMemo(() => conv.events.filter((e) => e.kind !== 'STATE').slice(-10), [conv.events]);

  return (
    <dialog
      id="maintDlg"
      className="maint"
      ref={dlg}
      onClose={() => maintainDialog.close()}
      onMouseDown={(e) => {
        downOn.current = e.target;
      }}
      onClick={(e) => {
        // 바깥(배경)을 눌렀을 때만 닫는다 — 안에서 글을 끌어 선택하다 밖에서 놓은 경우는 제외
        if (e.target === dlg.current && downOn.current === dlg.current) {
          dlg.current.close();
        }
      }}
    >
      <MaintainHead
        info={info}
        thread={conv.thread}
        model={model}
        onThread={select}
        onNew={() => {
          select(null);
          input.current?.focus();
        }}
        onModel={(m) => {
          setModel(m);
          writeText(KEYS.maintModel, m || null);
        }}
        onClose={() => dlg.current?.close()}
      />
      <div className="mbody" id="mtBody" ref={body} onScroll={onScroll}>
        {conv.turns.length === 0 ? (
          <MaintainEmpty
            onHint={(h) => {
              if (input.current !== null) {
                input.current.value = h;
                input.current.focus();
              }
            }}
          />
        ) : null}
        {conv.turns.map((t) => (
          <TurnView key={t.id} turn={t} log={log} running={conv.running} now={now} onAbort={abort} />
        ))}
      </div>
      <div className={`mnote ${note?.k ?? ''}`} id="mtNote">
        {note?.m ?? ''}
      </div>
      <div className="mstat" id="mtStat">
        <RepoLine status={status} />
        <span className="sp" />
        {s !== null && ((s.ahead ?? 0) > 0 || (s.branch && !s.upstream && !s.error)) ? (
          <button
            type="button"
            className="btn sm"
            id="mtPush"
            disabled={busy}
            title={busy ? '작업이 끝난 뒤에 누를 수 있습니다' : undefined}
            onClick={() => void push()}
          >
            푸시{s.ahead ? ` ${s.ahead}건` : ''}
          </button>
        ) : null}
        {s?.restartNeeded === true ? (
          <button
            type="button"
            className="btn sm primary"
            id="mtRestart"
            disabled={busy}
            title={busy ? '작업이 끝난 뒤에 누를 수 있습니다' : '프로그램이 바뀌었습니다 — 재시작해야 반영됩니다'}
            onClick={() => void restart()}
          >
            <Refresh />
            재시작 적용
          </button>
        ) : null}
      </div>
      <div className="minput">
        <textarea
          className="in"
          id="mtInput"
          rows={2}
          ref={input}
          onKeyDown={onKey}
          placeholder="플랫폼에 대해 물어보거나 수정할 것을 입력하세요. 예) 리서치 탭에서 후속 질문이 안 보내져 — 원인 찾아서 수정해 줘   (Enter 전송 · Shift+Enter 줄바꿈)"
        />
        <button
          type="button"
          className="btn primary"
          id="mtSend"
          title="보내기 (Enter)"
          disabled={live || sending}
          onClick={() => void send()}
        >
          <Send />
        </button>
      </div>
    </dialog>
  );
}
