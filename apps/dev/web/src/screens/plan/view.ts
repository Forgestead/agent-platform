import type { PlanIssueView, PlanRow, PlanState } from '@api/plan.ts';

import { STATE_NAMES, stateClass } from '../../lib/format.ts';

/** 계획 화면의 표시 규칙(그리지 않는 것만 — 시험이 본다). */

export const PLAN_BADGE: Readonly<Record<PlanState, readonly [string, string]>> = {
  DRAFTING: ['run', '조사 중'],
  REVIEW: ['wait', '승인 대기'],
  RUNNING: ['run', '진행 중'],
  PAUSED: ['wait', '일시정지'],
  DONE: ['ok', '완료'],
  CLOSED: ['gray', '닫음'],
  FAILED: ['err', '실패'],
};

export const isOpen = (s: PlanState): boolean => s !== 'DONE' && s !== 'CLOSED';

/** 주소 `#p=<계획 id>` */
export function planId(hash: string): number | null {
  const m = /[#&]p=(\d+)/.exec(hash);
  return m === null ? null : Number(m[1]);
}

/** 목록 한 줄의 작은 글 */
export function progressLine(p: Pick<PlanRow, 'state' | 'finished' | 'total' | 'current'>): string {
  if (p.total === 0) {
    return '';
  }
  const count = p.state === 'REVIEW' || p.state === 'DRAFTING' ? `이슈 ${p.total}개` : `이슈 ${p.finished}/${p.total} 완료`;
  return p.current === null ? count : `${count} · ${p.current}`;
}

/** 이슈 한 줄의 상태: 이슈 에이전트가 맡았으면 그 세션의 상태 */
export function issueBadge(i: Pick<PlanIssueView, 'state' | 'session'>): readonly [string, string] {
  switch (i.state) {
    case 'DONE':
      return ['ok', '완료'];
    case 'SKIPPED':
      return ['gray', '건너뜀'];
    case 'WAITING':
      return ['gray', '대기 중'];
    case 'RUNNING':
      break;
  }
  if (i.session === null) {
    return ['wait', '시작 전'];
  }
  // 이슈 에이전트는 PR 을 올리고 끝났지만 아직 병합되지 않았다
  if (i.session.state === 'DONE') {
    return ['wait', '병합 대기'];
  }
  return [stateClass(i.session.state), STATE_NAMES[i.session.state] ?? i.session.state];
}

/** 자리를 하나 옮긴다. 끝이면 그대로 */
export function move<T>(list: readonly T[], from: number, step: -1 | 1): readonly T[] {
  const to = from + step;
  if (to < 0 || to >= list.length) {
    return list;
  }
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(to, 0, x!);
  return out;
}
