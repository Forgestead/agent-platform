import type { IssueSessionView } from '@api/agent.ts';
import { RESEARCH_EVENT_BASE } from '@api/research.ts';

import { STATE_NAMES } from '../../lib/format.ts';

/** 에이전트 화면의 계산이 함께 쓰는 단계 표와 작은 도우미(순수 함수, 시험한다). */

/** 스테퍼의 단계(칸 수는 화면이 `.steps` 의 `--n` 으로 넘긴다 — CSS 에 박아 둔 수가 없다) */
export const STEPS: readonly { readonly k: string; readonly n: string; readonly wait?: true }[] = [
  { k: 'ANALYZING', n: '분석' },
  { k: 'DESIGN_WAIT', n: '설계 확인', wait: true },
  { k: 'FIXING', n: '코드 수정' },
  { k: 'VERIFYING', n: '검증' },
  { k: 'REVIEW_WAIT', n: '리뷰 확인', wait: true },
  { k: 'PUSHING', n: '푸시 · PR' },
  { k: 'DONE', n: '완료' },
];
export const ORDER: Readonly<Record<string, number>> = {
  NEW: 0,
  PREPARING: 1,
  ANALYZING: 1,
  READY: 2,
  DESIGN_WAIT: 2,
  FIXING: 3,
  VERIFYING: 4,
  REVIEW_WAIT: 5,
  PUSHING: 6,
  DONE: 7,
};
/**
 * PR 뒤 자동화를 켠 세션의 스테퍼(§7, 열 칸): … 푸시 · PR → CI(↔ PR 수정, 「n회차」) → 리뷰(3.6.0, 「n회차」) → 병합 확인 → 완료.
 * 리뷰 수준이 「끔」이거나 CI 가 통과하지 못해 리뷰 없이 병합 대기로 간 세션은 리뷰 칸을 시간 없이 지나간다(자동으로 넘어간 설계 확인 칸과 같다).
 */
export const PR_STEPS: readonly { readonly k: string; readonly n: string; readonly wait?: true }[] = [
  ...STEPS.slice(0, -1),
  { k: 'CI_WAIT', n: 'CI' },
  { k: 'PR_REVIEWING', n: '리뷰' },
  { k: 'MERGE_WAIT', n: '병합 확인', wait: true },
  { k: 'DONE', n: '완료' },
];
export const PR_ORDER: Readonly<Record<string, number>> = {
  ...ORDER,
  CI_WAIT: 7,
  PR_FIXING: 7,
  PR_REVIEWING: 8,
  MERGE_WAIT: 9,
  MERGING: 9,
  DONE: 10,
};
/** 스테퍼에서 다른 칸에 함께 드는 상태: PR 수정(CI 실패·리뷰 지적·피드백)은 CI 칸, 병합 중은 병합 확인 칸. */
export const STEP_OF_STATE: Readonly<Record<string, string>> = { PR_FIXING: 'CI_WAIT', MERGING: 'MERGE_WAIT' };
export const PR_STATES: ReadonlySet<string> = new Set(['CI_WAIT', 'PR_REVIEWING', 'PR_FIXING', 'MERGE_WAIT', 'MERGING']);

export type StepSession = Pick<IssueSessionView, 'state'> &
  Partial<Pick<IssueSessionView, 'prAutomation' | 'ciFixRounds' | 'reviewFixRounds'>>;

/** 세션의 스테퍼 칸과 순서. PR 뒤 자동화를 켜고 PR 을 올린 세션(PUSHING 에서 떠 둔 `prAutomation`)만 긴 스테퍼다. */
export function stepsFor(s: StepSession): { readonly steps: typeof STEPS; readonly order: Readonly<Record<string, number>> } {
  return s.prAutomation === true || PR_STATES.has(s.state) ? { steps: PR_STEPS, order: PR_ORDER } : { steps: STEPS, order: ORDER };
}
/** 활동 로그 줄 머리의 기호 */
export const ICON: Readonly<Record<string, string>> = {
  STATE: '⇢',
  INFO: 'ℹ',
  REPLY: '💬',
  ANSWER: '✎',
  CLAUDE: '✦',
  TOOL: '›',
  TOOL_RESULT: '↳',
  TEXT: '…',
  GIT: '⎇',
  REMOTE: '⬡',
  ERROR: '✖',
};
/** 타임라인에서 빼는 종류(활동 로그에만) */
export const HIDDEN_TL: ReadonlySet<string> = new Set(['TOOL', 'TOOL_RESULT', 'TEXT']);
/** 이슈 세션 이벤트의 세션 id 는 이보다 작다(리서치·플랫폼 관리·작업 공간은 10억 이상) */
export const ISSUE_EVENT_MAX = RESEARCH_EVENT_BASE;

/** 대화에서 사용자의 말 옆에 붙는 전달 상태 */
export const CHAT_STATUS: Readonly<Record<'waiting' | 'delivered' | 'dropped', string>> = {
  waiting: '전달 대기',
  delivered: '전함',
  dropped: '전하지 못함(작업이 먼저 끝남)',
};
/** 대화를 바꿀 수 있는 이벤트 */
const CHAT_KINDS: ReadonlySet<string> = new Set(['REPLY', 'ANSWER', 'STATE', 'CLAUDE']);

/**
 * 대화를 다시 읽을 때를 가리는 값: 대화를 바꿀 수 있는 마지막 이벤트 id. 전달을 기다리는 말이 있으면 모든 이벤트로 본다 —
 * 읽혔다는 신호는 이벤트로 오지 않는다.
 */
export function chatVersion(events: readonly { readonly id: number; readonly kind: string }[], waiting: boolean): number {
  return events.filter((e) => waiting || CHAT_KINDS.has(e.kind)).at(-1)?.id ?? 0;
}

export const isActive = (st: string | null | undefined): boolean => !(st === 'DONE' || st === 'FAILED' || st === 'ABORTED');
export const isWaiting = (st: string | null | undefined): boolean => st === 'DESIGN_WAIT' || st === 'REVIEW_WAIT' || st === 'MERGE_WAIT';
export const repoName = (path: string): string => path.split('/').pop() ?? path;
export const stateName = (st: string): string => STATE_NAMES[st] ?? st;
