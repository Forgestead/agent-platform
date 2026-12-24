import { AUTONOMY_BUDGET, type HarnessStatusView, type ManagerMessageView } from '@api/harness.ts';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';

import { api, errorText } from '../../lib/api.ts';
import { clock } from '../../lib/format.ts';
import { useResource } from '../../lib/resource.ts';
import { hrefOf } from '../../lib/router.ts';
import { AppLink, LongText, Skeleton } from '../../ui/bits.tsx';
import { Plus, Send } from '../../ui/icons.tsx';
import { confirmAsk } from '../../ui/Modal.tsx';
import { toast } from '../../ui/toast.tsx';
import { SetupBand } from '../start/SetupBand.tsx';
import { Approvals } from './Approvals.tsx';

const AUTHOR: Readonly<Record<ManagerMessageView['author'], string>> = { user: '나', manager: 'Manager', system: '진행' };

/**
 * Research Manager 와의 대화. Manager 가 작업을 나눠 에이전트에게 맡기고, 검증과 병합 결과를 「진행」 글로 받는다.
 * 사람이 정할 것(승인)은 대화 위 카드로 뜬다. Enter 보내기, Shift+Enter 줄바꿈.
 */
export function ManagerChat({ projectId, status }: { readonly projectId: number; readonly status: HarnessStatusView | null }) {
  const res = useResource(`h-msgs:${projectId}`, (signal) => api.harness.messages(projectId, signal), {
    projectId,
    kinds: ['h-message'],
    delay: 150,
  });
  const msgs = res.data ?? [];
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [msgs.length]);

  const off = status !== null && !status.enabled;
  const send = async () => {
    const msg = text.trim();
    if (msg === '' || sending || off) {
      return;
    }
    setSending(true);
    try {
      const { message } = await api.harness.say(projectId, msg);
      res.mutate((d) => [...d, message]);
      setText('');
    } catch (e) {
      toast(errorText(e), 'err');
    } finally {
      setSending(false);
    }
  };
  const reset = async () => {
    if (
      !(await confirmAsk({
        title: 'Manager 새 대화',
        body: '다음 메시지부터 Manager가 앞 대화의 맥락 없이 시작합니다. 작업과 기록은 그대로입니다.',
        ok: '새로 시작',
      }))
    ) {
      return;
    }
    try {
      await api.harness.reset(projectId);
      toast('다음 메시지부터 새 대화로 시작합니다.', 'ok');
    } catch (e) {
      toast(errorText(e), 'err');
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !e.altKey) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <section className="lab-mgr" aria-label="Research Manager">
      <div className="lab-pane-h">
        <b>Research Manager</b>
        {status?.managerBusy ? (
          <span className="badge run">
            <span className="spin" aria-hidden="true" /> 생각하는 중
          </span>
        ) : null}
        <span className="sp" />
        {status === null ? null : (
          <span className="muted" title="사용자 메시지 없이 Manager가 스스로 진행할 수 있는 남은 횟수">
            자율 {status.budgetLeft}회
          </span>
        )}
        <button type="button" className="icon-btn" onClick={() => void reset()} aria-label="Manager 새 대화" title="새 대화">
          <Plus size={14} />
        </button>
      </div>
      <Approvals projectId={projectId} />
      <div className="lab-msgs" aria-live="polite">
        {res.data === null ? (
          <Skeleton lines={3} />
        ) : msgs.length === 0 ? (
          <p className="muted lab-msgs-empty">
            연구 목표나 다음에 할 일을 적으면 Manager가 작업으로 나눠 에이전트에게 맡깁니다. 예: 「H3 근거를 보강할 실험을 계획하고 실행해
            줘」
          </p>
        ) : (
          msgs.map((m) => (
            <div key={m.id} className={`lab-msg ${m.author}`}>
              <div className="lab-msg-h">
                <b>{AUTHOR[m.author]}</b> <span className="muted">{clock(m.createdAt)}</span>
              </div>
              <LongText text={m.text} md={m.author !== 'user'} lines={m.author === 'system' ? 3 : 12} />
            </div>
          ))
        )}
        <div ref={bottom} />
      </div>
      {off ? (
        <div className="callout lab-start">
          {status?.reason ?? '이 프로젝트에서는 연구실을 쓸 수 없습니다.'}
          {status?.governance === false ? (
            <AppLink href={hrefOf('start')} className="btn sm">
              연구 방향 정하기
            </AppLink>
          ) : null}
        </div>
      ) : (
        <SetupBand projectId={projectId} />
      )}
      <div className="lab-compose">
        <textarea
          className="in"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKey}
          placeholder="Manager에게 (Enter 보내기, Shift+Enter 줄바꿈)"
          disabled={off}
          aria-label="Manager에게 보낼 메시지"
        />
        <button
          type="button"
          className="btn primary"
          onClick={() => void send()}
          disabled={off || sending || text.trim() === ''}
          aria-label="보내기"
        >
          <Send size={15} />
        </button>
      </div>
    </section>
  );
}
