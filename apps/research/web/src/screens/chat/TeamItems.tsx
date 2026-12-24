import type { FlowItem } from '@api/flow.ts';
import type { ManagerMessageView } from '@api/harness.ts';

import { ago, clock, fullTime } from '../../lib/format.ts';
import { AppLink, LongText } from '../../ui/bits.tsx';
import { CheckBadge, StepBar } from '../../ui/team.tsx';

type Of<T extends FlowItem['type']> = Extract<FlowItem, { type: T }>;

/** 사람이 연구팀에 한 말. 대화의 Claude 에게 한 말과 섞이지 않게 상대를 적는다. */
export function SayItem({ item }: { readonly item: Of<'say'> }) {
  return (
    <article className="turn" aria-label="연구팀에게 한 말">
      <div className="q">
        <div className="bub">
          <span className="bub-to">연구팀에게</span>
          {item.message.text}
        </div>
      </div>
    </article>
  );
}

/** 연구팀(Manager)의 글. 되물은 것에는 「답하기」로 답한다. */
export function TeamItem({ item, onReply }: { readonly item: Of<'team'>; readonly onReply: () => void }) {
  return (
    <article className="turn" aria-label="연구팀의 답">
      <div className="a">
        <LongText text={item.message.text} md lines={12} className="a-text" />
        <div className="a-foot">
          <span className="chip sm accent">연구팀</span>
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

/** 맡긴 작업 하나의 진행 카드. 상태가 바뀌면 새 글을 쌓지 않고 이 카드가 바뀐다. */
export function TaskItem({ item, onSay }: { readonly item: Of<'task'>; readonly onSay: () => void }) {
  const t = item.task;
  return (
    <article className="card tm-flow" aria-label={`맡긴 작업: ${t.title}`}>
      <div className="tm-task-h">
        <span className="chip sm accent">연구팀</span>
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
          연구팀에 말하기
        </button>
      </div>
    </article>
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
