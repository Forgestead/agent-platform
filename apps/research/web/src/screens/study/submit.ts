import {
  CHECK_STATES,
  type CheckState,
  type FormCheck,
  type ScheduleStep,
  STEP_LABELS,
  type SubmissionBoard,
  type SubmissionResult,
  type VenueView,
} from '@api/submission.ts';

/** 투고 화면의 계산(시험: test/submit.test.ts). */

export const CHECK_TONE: Readonly<Record<CheckState, string>> = { bad: 'err', warn: 'wait', info: 'gray', ok: 'ok' };
export const RESULT_TONE: Readonly<Record<SubmissionResult, string>> = {
  ACCEPTED: 'ok',
  REVISION: 'wait',
  REJECTED: 'err',
  WITHDRAWN: 'gray',
};

/** 마감까지 남은 날. */
export function daysText(left: number | null): string {
  return left === null ? '마감일 없음' : left > 0 ? `마감 ${left}일 전` : left === 0 ? '오늘 마감' : `마감 ${-left}일 지남`;
}
export function daysTone(left: number | null): string {
  return left === null || left < 0 ? 'gray' : left <= 3 ? 'err' : left <= 14 ? 'wait' : 'run';
}

/** `2027-03-01` 을 `3월 1일` 로. 연도가 다르면 연도도. */
export function dayText(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${day.slice(0, 4) === today.slice(0, 4) ? '' : `${y}년 `}${m}월 ${d}일`;
}

/** 이 기기의 오늘. */
export function todayOf(at: Date): string {
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
}

/** 답을 기다리는 투고가 있는가. */
export const waiting = (v: Pick<VenueView, 'submissions'>): boolean => v.submissions[0]?.result === null;

/** 같은 원고를 심사하고 있는 다른 투고처. */
export function elsewhere(b: Pick<SubmissionBoard, 'venues'>, venueId: number): string[] {
  return b.venues.filter((v) => v.id !== venueId && waiting(v)).map((v) => v.name);
}

/** 먼저 볼 것(맞지 않음, 확인 필요)과 접어 둘 것. */
export function splitChecks(checks: readonly FormCheck[]): { readonly open: readonly FormCheck[]; readonly rest: readonly FormCheck[] } {
  const by = (states: readonly CheckState[]) =>
    CHECK_STATES.filter((s) => states.includes(s)).flatMap((s) => checks.filter((c) => c.state === s));
  return { open: by(['bad', 'warn']), rest: by(['info', 'ok']) };
}

export function checksText(checks: readonly FormCheck[]): string {
  const n = (s: CheckState) => checks.filter((c) => c.state === s).length;
  return n('bad') > 0
    ? `규정에 맞지 않는 항목 ${n('bad')}개를 수정해야 합니다.`
    : n('warn') > 0
      ? `규정에 어긋난 항목은 없습니다. ${n('warn')}개는 직접 확인해 주세요.`
      : '규정에 어긋난 항목이 없습니다.';
}

/** 일정이 늦었을 때 한 줄. 늦지 않았으면 null. */
export function lateText(steps: readonly ScheduleStep[]): string | null {
  const late = steps.filter((s) => s.late).map((s) => STEP_LABELS[s.id]);
  return late.length === 0 ? null : `예정보다 늦은 단계: ${late.join(', ')}`;
}

/** 투고처 하나에서 지금 할 일 한 줄. 더 할 일이 없으면 null. */
export function venueStep(
  v: Pick<VenueView, 'submissions' | 'reading' | 'deadline' | 'daysLeft' | 'stale' | 'report'>,
  versions: SubmissionBoard['versions'],
): string | null {
  const last = v.submissions[0];
  if (last !== undefined && last.result === null) {
    return '심사 결과를 기다리고 있습니다. 결과가 오면 「결과 입력」으로 기록해 주세요.';
  }
  if (last?.result === 'ACCEPTED' || last?.result === 'REJECTED') {
    return null;
  }
  if (v.reading === 'RUNNING') {
    return '규정을 확인하고 있습니다.';
  }
  if (v.deadline === null) {
    return '「수정」에서 마감일을 입력해 주세요.';
  }
  if (v.daysLeft !== null && v.daysLeft < 0) {
    return '마감이 지났습니다. 마감일이 맞는지 확인하거나 다른 투고처를 추가해 주세요.';
  }
  const version = versions[0];
  if (version === undefined) {
    return '원고에서 투고본을 확정해 주세요.';
  }
  if (v.stale) {
    return '「규정 다시 확인」을 눌러 바뀐 규정이 없는지 확인해 주세요.';
  }
  const r = v.report;
  if (r?.state === 'RUNNING') {
    return '양식을 점검하고 있습니다.';
  }
  if (r === null || r.state === 'FAILED' || r.versionId !== version.id || r.outdated) {
    return '「점검 시작」을 눌러 투고본이 규정에 맞는지 확인해 주세요.';
  }
  const bad = r.checks.filter((c) => c.state === 'bad').length;
  return bad > 0
    ? `규정에 맞지 않는 항목 ${bad}개를 수정하고 투고본을 다시 확정해 주세요.`
    : '투고 시스템에서 제출한 뒤 「제출 기록」을 눌러 주세요.';
}
