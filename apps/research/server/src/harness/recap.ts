import {
  type ApprovalOption,
  type ClaimChange,
  type ClaimStanding,
  type GovernanceView,
  type RecapView,
  taskProgress,
  TERMINAL_TASK_STATES,
} from '../api/harness.ts';
import type { HarnessApprovalRow } from '../db/schema.ts';
import type { ExperimentService } from '../experiment/experiment-service.ts';
import type { RecordService } from '../record/record-service.ts';
import type { ReferenceService } from '../reference/reference-service.ts';
import type { AuditStore } from './audit-store.ts';
import type { HarnessService } from './harness-service.ts';
import { type ClaimMark, claimMarks } from './loop-progress.ts';
import type { MarkStore } from './mark-store.ts';
import type { HarnessStore } from './store.ts';

/** 이보다 오래 보지 않았으면 다시 온 것으로 보고, 마지막으로 본 때부터 센다. */
const AWAY_MS = 4 * 60 * 60_000;
const FINDINGS = 5;
type Marks = Readonly<Record<string, ClaimMark>>;

interface RecapDeps {
  readonly store: HarnessStore;
  readonly visits: AuditStore;
  readonly marks: MarkStore;
  readonly harness: HarnessService;
  readonly experiments: ExperimentService;
  readonly records: RecordService;
  readonly references: ReferenceService;
  readonly now: () => number;
}

/** 「지난번 이후」: 사람이 현황을 마지막으로 본 때와 지금을 견준다. */
export class RecapService {
  readonly #d: RecapDeps;

  constructor(deps: RecapDeps) {
    this.#d = deps;
  }

  async #marks(projectId: number): Promise<{ readonly snap: GovernanceView; readonly marks: Record<string, ClaimMark> }> {
    const snap = await this.#d.harness.governance(projectId);
    const ids = snap.charter.map((e) => e.id).filter((id) => id !== 'CC');
    return { snap, marks: claimMarks(snap, this.#d.store.verifiedDigests(projectId), ids) };
  }

  /** 현황을 열었다. 바뀐 것이 없으면 null. */
  async visit(projectId: number): Promise<RecapView | null> {
    const { visits } = this.#d;
    const { snap, marks } = await this.#marks(projectId);
    const now = new Date(this.#d.now());
    this.#d.marks.record(projectId, marks, now);
    const last = visits.visit(projectId);
    if (last === null) {
      visits.saveVisit({ projectId, seenAt: now, sinceAt: now, before: marks, latest: marks });
      return null;
    }
    const back = now.getTime() - last.seenAt.getTime() > AWAY_MS;
    const since = back ? last.seenAt : last.sinceAt;
    const before = back ? last.latest : last.before;
    visits.saveVisit({ projectId, seenAt: now, sinceAt: since, before, latest: marks });
    return this.#build(projectId, since, now, claimChanges(snap, before, marks));
  }

  /** 「확인했습니다」: 지금부터 다시 센다. */
  async done(projectId: number): Promise<void> {
    const { marks } = await this.#marks(projectId);
    const now = new Date(this.#d.now());
    this.#d.visits.saveVisit({ projectId, seenAt: now, sinceAt: now, before: marks, latest: marks });
  }

  #build(projectId: number, since: Date, now: Date, claims: ClaimChange[]): RecapView | null {
    const { store, experiments, records, references } = this.#d;
    const after = (at: Date | null) => at !== null && at.getTime() > since.getTime();
    const tasks = store
      .tasks(projectId, 500)
      .filter((t) => TERMINAL_TASK_STATES.includes(t.state) && t.state !== 'CANCELLED' && after(t.updatedAt))
      .map((t) => {
        const { label, tone } = taskProgress(t.state);
        return { id: t.id, title: t.title, label, tone, claims: t.claims };
      });
    const ended = [
      ...store
        .runs(projectId, 500)
        .filter((r) => after(r.endedAt))
        .map((r) => r.state),
      ...experiments
        .list(projectId)
        .filter((e) => after(e.finishedAt))
        .map((e) => e.status),
    ];
    const count = (state: string) => ended.filter((x) => x === state).length;
    const view: RecapView = {
      since: since.getTime(),
      days: Math.floor((now.getTime() - since.getTime()) / 86_400_000),
      claims,
      tasks,
      runs: { done: count('DONE'), failed: count('FAILED') },
      decisions: store
        .approvals(projectId, 500)
        .filter((a) => after(a.decidedAt))
        .map((a) => ({ id: a.id, title: a.title, result: decided(a) })),
      findings: records
        .findings(projectId)
        .filter((f) => after(f.createdAt))
        .slice(0, FINDINGS)
        .map((f) => f.text),
      papers: references.list(projectId).filter((r) => after(r.createdAt)).length,
    };
    const empty = claims.length + tasks.length + ended.length + view.decisions.length + view.findings.length + view.papers === 0;
    return empty ? null : view;
  }
}

function decided(a: HarnessApprovalRow): string {
  const picked: ApprovalOption | undefined = (a.options ?? [])[a.choice ?? -1];
  return a.state === 'REJECTED' ? '거절' : (picked?.label ?? '승인');
}

/** 처지가 바뀌었거나 검증된 근거가 는 주장. */
export function claimChanges(snap: GovernanceView, before: Marks, now: Marks): ClaimChange[] {
  return Object.entries(now)
    .filter(([id, m]) => m.standing !== 'RETIRED' && (before[id]?.standing !== m.standing || before[id]?.verified !== m.verified))
    .map(([id, m]) => {
      const was = before[id];
      return {
        id,
        title: snap.charter.find((e) => e.id === id)?.title ?? '',
        from: was === undefined || was.standing === 'RETIRED' ? null : (was.standing as ClaimStanding),
        to: m.standing as ClaimStanding,
        verifiedBefore: was?.verified ?? 0,
        verifiedNow: m.verified,
      };
    });
}
