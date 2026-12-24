import {
  type AutoMode,
  type ClaimResult,
  type GovernanceView,
  type HourRange,
  type RoundOutcome,
  type TaskState,
  TERMINAL_TASK_STATES,
  type WorkerRole,
} from '../api/harness.ts';
import { claimStatuses } from './claim-status.ts';
import { evidenceDigest } from './evidence-check.ts';
import { idList } from './goal.ts';

/** 자동 진행이 진전을 재는 계산. 에이전트의 말이 아니라 기준 문서와 검증 기록에서만 만든다(시험: loop-progress.test.ts). */

/** 한 주장의 어느 때 기록. */
export interface ClaimMark {
  /** 플랫폼이 검증한 근거의 수(지지, 반박, 미확정 모두). */
  readonly verified: number;
  /** 확정된 판정 기준의 수. */
  readonly criteria: number;
  /** 근거가 어느 쪽인가. 폐지했으면 RETIRED. */
  readonly standing: string;
}

export function claimMarks(snap: GovernanceView, verified: ReadonlySet<string>, claims: readonly string[]): Record<string, ClaimMark> {
  const all = new Map(claimStatuses(snap, verified, []).map((c) => [c.id, c]));
  return Object.fromEntries(
    claims.map((id) => {
      const checked = snap.evidence.filter((e) => idList(e.fields['주장']).includes(id) && verified.has(evidenceDigest(e))).length;
      const claim = all.get(id);
      return [id, { verified: checked, criteria: claim?.criteria.length ?? 0, standing: claim?.standing ?? 'RETIRED' }];
    }),
  );
}

export interface RoundTask {
  readonly role: WorkerRole;
  readonly state: TaskState;
  readonly claims: readonly string[];
}

/** 이 작업을 더 기다리지 않아도 되는가. 사람의 승인이나 병합을 기다리는 일은 다음 일을 막지 않는다. */
export function settled(state: TaskState, autoMerge: boolean): boolean {
  return TERMINAL_TASK_STATES.includes(state) || state === 'AWAITING_APPROVAL' || (state === 'PUBLISHING' && !autoMerge);
}

/** 진전을 따지지 않는 일: 사람을 기다리거나 사람이 취소했거나, 근거를 만들지 않는 문헌과 원고. */
function neutral(t: RoundTask): boolean {
  switch (t.state) {
    case 'AWAITING_APPROVAL':
    case 'PUBLISHING':
    case 'CANCELLED':
      return true;
    case 'MERGED':
    case 'CONCLUDED':
      return t.role === 'literature' || t.role === 'writer';
    default:
      return false;
  }
}

/** 주장마다의 결과. 검증된 근거가 늘거나, 기준이 정해지거나, 근거의 방향이 바뀌면 진전이다. */
export function claimResults(
  before: Readonly<Record<string, ClaimMark>>,
  after: Readonly<Record<string, ClaimMark>>,
  tasks: readonly RoundTask[],
): Record<string, ClaimResult> {
  return Object.fromEntries(
    Object.entries(before).map(([id, was]) => {
      const now = after[id] ?? was;
      if (now.verified > was.verified || now.criteria > was.criteria || now.standing !== was.standing) {
        return [id, 'progress'];
      }
      const mine = tasks.filter((t) => t.claims.includes(id));
      return [id, mine.every(neutral) ? 'skip' : 'none'];
    }),
  );
}

export function roundOutcome(results: Readonly<Record<string, ClaimResult>>): RoundOutcome {
  const all = Object.values(results);
  return all.includes('progress') ? 'progress' : all.includes('none') ? 'none' : 'skip';
}

/** 그 주장에서 진전 없이 이어진 바퀴 수. `rounds` 는 최근 것부터. `since` 뒤의 것만 센다(사람이 계속하라고 한 때). */
export function stalled(
  rounds: readonly { readonly results: Readonly<Record<string, ClaimResult>> | null; readonly endedAt: Date | null }[],
  claim: string,
  since: number,
): number {
  let n = 0;
  for (const r of rounds) {
    const result = r.results?.[claim];
    if (result === undefined || result === 'skip') {
      continue;
    }
    if (result === 'progress' || (r.endedAt?.getTime() ?? 0) <= since) {
      break;
    }
    n++;
  }
  return n;
}

export function inHours(range: HourRange | null, at: Date): boolean {
  if (range === null || range.from === range.to) {
    return true;
  }
  const h = at.getHours();
  return range.from < range.to ? h >= range.from && h < range.to : h >= range.from || h < range.to;
}

export function hoursText(range: HourRange): string {
  return `${range.from}시~${range.to}시`;
}

/** 이 PC 의 시각으로 그날의 처음. */
export function dayStart(at: Date): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

/** 새 일을 시작해도 되는가. 일시정지하면 시작한 일만 끝낸다. */
export function mayStart(mode: AutoMode): boolean {
  return mode !== 'PAUSED';
}
