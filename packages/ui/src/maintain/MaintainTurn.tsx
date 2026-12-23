import { isLiveTurn, type MaintainActivity, type MaintainTurnView } from '@forgestead/agent-core/api/maintain.ts';
import { useEffect, useMemo, useState } from 'react';

import { ago, duration } from '../format.ts';
import { mdLite } from '../md-lite.ts';

/** 처리 중에 보이는 활동 줄 수. */
const SHOWN = 10;
const STATE_NAMES: Readonly<Partial<Record<MaintainTurnView['state'], string>>> = { FAILED: '실패', ABORTED: '중단됨' };

/** 플랫폼 관리 창의 요청 하나와 답. 처리 중이면 지난 시간과 최근 활동을 보인다. */
export function MaintainTurn({
  turn,
  activity,
  onAbort,
}: {
  readonly turn: MaintainTurnView;
  /** 마지막 요청의 활동. */
  readonly activity: readonly MaintainActivity[];
  readonly onAbort: (id: number) => void;
}) {
  return (
    <>
      <div className="mq">
        <div className="bub">{turn.question}</div>
      </div>
      {isLiveTurn(turn) ? (
        <Working turn={turn} activity={activity.filter((a) => a.turnId === turn.id)} onAbort={onAbort} />
      ) : (
        <Finished turn={turn} />
      )}
    </>
  );
}

function Working({ turn, activity, onAbort }: Parameters<typeof MaintainTurn>[0]) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="ma live">
      <div className="mlh">
        <span className="spin" aria-hidden="true" />
        <b>{turn.state === 'NEW' ? '시작하는 중…' : '작업 중'}</b>
        <span className="mm">
          {turn.startedAt === null ? '' : duration(now - turn.startedAt)}
          {turn.model === null ? '' : ` · ${turn.model}`}
        </span>
        <span className="sp" />
        <button type="button" className="btn sm danger" onClick={() => onAbort(turn.id)}>
          중단
        </button>
      </div>
      <div className="mlog">
        {activity.slice(-SHOWN).map((a) => (
          <div key={a.seq} className={a.kind === 'ERROR' ? 'e' : a.kind === 'TEXT' ? 't' : ''}>
            {a.kind === 'TOOL' ? '▸ ' : ''}
            {a.message}
          </div>
        ))}
      </div>
    </div>
  );
}

function Finished({ turn }: { readonly turn: MaintainTurnView }) {
  const html = useMemo(() => (turn.answer === null ? '' : mdLite(turn.answer)), [turn.answer]);
  const state = STATE_NAMES[turn.state];
  const meta = [
    turn.turns > 0 ? `${turn.turns}턴` : '',
    turn.elapsedMs > 0 ? duration(turn.elapsedMs) : '',
    ago(turn.finishedAt ?? turn.createdAt),
  ];
  return (
    <div className={`ma${state === undefined ? '' : ' bad'}`}>
      {html === '' ? null : <div className="md" dangerouslySetInnerHTML={{ __html: html }} />}
      {turn.error === null ? null : <div className="merr">{turn.error}</div>}
      <div className="mmeta">
        {state === undefined ? null : <span className={`mst ${turn.state === 'FAILED' ? 'err' : ''}`}>{state}</span>}
        {meta.filter((m) => m !== '').join(' · ')}
      </div>
    </div>
  );
}
