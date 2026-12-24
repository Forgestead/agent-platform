import type { AuditFacts, AuditView, ClaimStatus, GovernanceView } from '../api/harness.ts';
import type { HarnessAuditRow, HarnessRoundRow, HarnessRunRow, HarnessTaskRow } from '../db/schema.ts';
import { targetClaims } from './goal.ts';

/** 점검에 쓰는 사실을 센다(순수 계산). `stalled` 는 그 주장이 진전 없이 이어진 바퀴 수. */
export function auditFacts(input: {
  readonly snap: GovernanceView;
  readonly statuses: readonly ClaimStatus[];
  readonly tasks: readonly HarnessTaskRow[];
  readonly runs: readonly HarnessRunRow[];
  readonly rounds: readonly HarnessRoundRow[];
  readonly stalled: (claim: string) => number;
  readonly since: Date;
  readonly now: Date;
}): AuditFacts {
  const from = input.since.getTime();
  const tasks = input.tasks
    .filter((t) => t.createdAt.getTime() >= from && t.state !== 'CANCELLED')
    .map((t) => ({ id: t.id, title: t.title, claims: targetClaims(input.snap, t.claims).filter((id) => id !== 'CC') }));
  const runs = input.runs.filter((r) => r.startedAt.getTime() >= from).map((r) => targetClaims(input.snap, r.claims ?? []));
  const rounds = input.rounds.filter((r) => r.state === 'DONE' && r.taskIds.length > 0 && r.startedAt.getTime() >= from);
  return {
    since: from,
    days: Math.max(1, Math.round((input.now.getTime() - from) / 86_400_000)),
    rounds: rounds.length,
    progressed: rounds.filter((r) => r.outcome === 'progress').length,
    claims: input.statuses.map((s) => {
      const mine = tasks.filter((t) => t.claims.includes(s.id)).length;
      return {
        id: s.id,
        title: s.title,
        standing: s.standing,
        tasks: mine,
        runs: runs.filter((c) => c.includes(s.id)).length,
        share: tasks.length === 0 ? 0 : Math.round((mine / tasks.length) * 100),
        stalled: input.stalled(s.id),
      };
    }),
    stray: tasks.filter((t) => t.claims.length === 0).map(({ id, title }) => ({ id, title })),
  };
}

export function auditView(r: HarnessAuditRow): AuditView {
  return {
    id: r.id,
    state: r.state,
    facts: r.facts,
    summary: r.summary,
    concerns: r.concerns,
    createdAt: r.createdAt.getTime(),
    endedAt: r.endedAt?.getTime() ?? null,
  };
}
