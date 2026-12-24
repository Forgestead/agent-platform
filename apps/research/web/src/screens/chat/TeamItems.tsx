import type { FlowItem } from '@api/flow.ts';
import type { HandoffView, ManagerMessageView } from '@api/harness.ts';

import { ago, clock, fullTime } from '../../lib/format.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { CheckBadge, StepBar } from '../../ui/team.tsx';

type Of<T extends FlowItem['type']> = Extract<FlowItem, { type: T }>;

/** 진행 중인 일에 사람이 한 답. */
export function SayItem({ item }: { readonly item: Of<'say'> }) {
  return (
    <article className="turn" aria-label="진행 중인 일에 한 답">
      <div className="q">
        <div className="bub">
          <span className="bub-to">진행 중인 일에 답장</span>
          {item.message.text}
        </div>
      </div>
    </article>
  );
}

/** 진행 에이전트(Manager)의 글. 되물은 것에는 「답하기」로 답한다. */
export function TeamItem({ item, onReply }: { readonly item: Of<'team'>; readonly onReply: () => void }) {
  return (
    <article className="turn" aria-label="진행 상황">
      <div className="a">
        <LongText text={item.message.text} md lines={12} className="a-text" />
        <div className="a-foot">
          <span className="chip sm accent">진행 상황</span>
          <span title={fullTime(item.at)}>{ago(item.at)}</span>
          <span className="sp" />
          <button type="button" className="btn xs" onClick={onReply}>
            답하기
          </button>
        </div>
      </div>
    </article>
  );
}

/** 작업 하나의 진행 카드. 상태가 바뀌면 새 글을 쌓지 않고 이 카드가 바뀐다. */
export function TaskItem({ item, onSay }: { readonly item: Of<'task'>; readonly onSay: () => void }) {
  const t = item.task;
  return (
    <article className="card tm-flow" aria-label={`작업: ${t.title}`}>
      <div className="tm-task-h">
        <span className="chip sm accent">작업</span>
        <b className="tm-task-t">{t.title}</b>
        <span className="sp" />
        <CheckBadge label={t.stateLabel} tone={t.tone} />
      </div>
      <StepBar step={t.step} tone={t.tone} />
      <p className="tm-note">{t.note}</p>
      <Notes notes={item.notes} />
      <div className="row wraps">
        <AppLink href={`/?task=${t.id}`} className="card-link">
          현황에서 자세히 보기
        </AppLink>
        <span className="sp" />
        <button type="button" className="btn sm" onClick={onSay}>
          이 작업에 답장
        </button>
      </div>
    </article>
  );
}

/** 답이 남긴 할 일. 답이 끝나면 자동으로 이어진다. 시작하지 못한 것은 그렇다고 적는다. */
export function NextWork({ h }: { readonly h: HandoffView }) {
  return (
    <section className="tm-hand" aria-label={`이어서 할 일: ${h.title}`}>
      <div>
        <span className="chip sm accent">이어서 할 일</span> <b>{h.title}</b>
      </div>
      <LongText text={h.sentText ?? h.brief} lines={3} />
      {h.state === 'SENT' ? null : (
        <p className="hint">{h.state === 'KEPT' ? '이 할 일은 시작하지 않았습니다.' : '이 답이 끝나면 시작합니다.'}</p>
      )}
    </section>
  );
}

/** 진행 알림(접힘). 대화를 밀어내지 않는다. */
export function Notes({ notes }: { readonly notes: readonly ManagerMessageView[] }) {
  if (notes.length === 0) {
    return null;
  }
  return (
    <details className="fold tm-notes">
      <summary>진행 알림 {notes.length}건</summary>
      <ul className="fold-body">
        {notes.map((n) => (
          <li key={n.id}>
            <span className="muted">{clock(n.createdAt)}</span> <span className="pre-wrap">{n.text}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
