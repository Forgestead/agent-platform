import type { AgentSpec, Field, TeamBook, TeamSpec, TeamSpot } from '@forgestead/agent-core/api/teams.ts';
import type { CSSProperties, PointerEvent } from 'react';

import { agentOf, brain } from '../lib/agents.ts';
import { LEAD_AT, seats, teamHeight } from '../lib/team-layout.ts';
import { Orb } from '../ui/orb.tsx';

const LEAD_SIZE = 64;
const MEMBER_SIZE = 42;

/** 팀의 색을 정하는 분야. 진행만 맡는 리더면 그 팀에서 가장 많은 분야다(모든 팀이 리더의 색이 되지 않게). */
export function teamField(book: TeamBook, t: TeamSpec): Field {
  const lead = t.lead === null ? undefined : agentOf(book, t.lead)?.field;
  if (lead !== undefined && lead !== 'lead') {
    return lead;
  }
  const count = new Map<Field, number>();
  for (const id of t.members) {
    const field = agentOf(book, id)?.field;
    if (field !== undefined && field !== 'lead' && field !== 'verify') {
      count.set(field, (count.get(field) ?? 0) + 1);
    }
  }
  return [...count].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'lead';
}

/** 분야의 색을 바탕에 옅게 쓴다(agents.css 의 `--tint`). */
export const tint = (field: Field): CSSProperties => ({ '--tint': `var(--f-${field})` }) as CSSProperties;

export interface ClusterHands {
  readonly onOpen: (a: AgentSpec) => void;
  readonly onGrab: (e: PointerEvent, a: AgentSpec) => void;
  /** 지금 이 팀에서 끌려 나간 에이전트 */
  readonly away: string | null;
  /** 끄는 에이전트가 리더 자리 위에 있는가 */
  readonly onLead: boolean;
}

/** 리더와 그 둘레에 선 팀원. `hands` 가 없으면 보기만 한다. */
export function Cluster({ book, t, hands }: { readonly book: TeamBook; readonly t: TeamSpec; readonly hands?: ClusterHands }) {
  const members = t.members.map((id) => agentOf(book, id)).filter((a) => a !== undefined);
  const lead = t.lead === null ? undefined : agentOf(book, t.lead);
  const spots = seats(members.length);
  const one = (a: AgentSpec, at: TeamSpot, size: number, kind: string) => {
    const style = { left: at.x, top: at.y - size / 2 };
    const inner = (
      <>
        <Orb a={a} size={size} />
        <span className="tok-name">{a.name}</span>
      </>
    );
    return hands === undefined ? (
      <div key={a.id} className={`tok ${kind}`} style={style}>
        {inner}
      </div>
    ) : (
      <button
        key={a.id}
        type="button"
        className={`tok ${kind} ${hands.away === a.id ? 'away' : ''}`}
        style={style}
        title={`${a.summary} (${brain(a)})`}
        onPointerDown={(e) => hands.onGrab(e, a)}
        onClick={() => hands.onOpen(a)}
      >
        {inner}
      </button>
    );
  };
  return (
    <div className="cluster" style={{ height: teamHeight(members.length) }}>
      {lead !== undefined && members.length > 0 ? <div className="orbit" /> : null}
      {lead !== undefined ? (
        one(lead, LEAD_AT, LEAD_SIZE, `lead ${hands?.onLead === true ? 'can' : ''}`)
      ) : members.length > 0 ? (
        <div className={`tok lead none ${hands?.onLead === true ? 'can' : ''}`} style={{ left: LEAD_AT.x, top: LEAD_AT.y - LEAD_SIZE / 2 }}>
          <i />
          <span className="tok-name">리더 없음</span>
        </div>
      ) : null}
      {members.map((a, i) => one(a, spots[i]!, MEMBER_SIZE, ''))}
    </div>
  );
}
