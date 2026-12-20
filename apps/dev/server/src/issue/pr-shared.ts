/** PR 단계 부품(`pr-*.ts`·`merge-gate-run.ts`)과 서비스가 함께 쓰는 형·상수·도우미. */

import { type RunResult, tokensText } from '../agent/coding-agent.ts';
import type { CiDetail } from '../api/agent.ts';
import { CI_WAIT, type IssueSession, PR_FIXING } from './session.ts';

/** 병합을 누가 했나(`issue_session.merge_kind`). auto = 자동 병합 관문을 지나 봇이 병합(3.7.0). */
export const MERGE_KINDS = ['human_button', 'human_github', 'unexpected', 'auto'] as const;
export type MergeKind = (typeof MERGE_KINDS)[number];

/**
 * 한 번의 PR 확인 결과(`evaluate` → `#apply`). `ended` 의 `head` 는 그 응답의 PR head — 병합을 누가 시켰는지 맞출 때 쓴다(N2).
 * `wait`·`stay` 의 `detail` 이 null 이면 CI 기록을 건드리지 않는다(I1 — 다른 head 의 체크를 쓰지 않을 때).
 */
export type PrOutcome =
  | {
      readonly kind: 'ended';
      readonly merged: boolean;
      readonly mergeSha: string | null;
      readonly head: string;
      readonly mergedAt?: Date | null;
    }
  | { readonly kind: 'foreign'; readonly head: string; readonly detail: CiDetail }
  /** 봇이 푸시 전에 적어 둔 뒤따르는 커밋이 GitHub head 다(C7 — 푸시와 `head_sha` 옮기기 사이에 끊겼다): head 를 옮기고 CI 를 처음부터. */
  | { readonly kind: 'botHead'; readonly head: string; readonly detail: CiDetail }
  | { readonly kind: 'wait'; readonly reason: string; readonly ciState: string; readonly detail: CiDetail | null }
  | { readonly kind: 'fix'; readonly ciState: 'failure' | 'local_failure'; readonly detail: CiDetail }
  /** 충돌(DIRTY)이고 봇이 기준 브랜치를 합칠 수 있다(3.9.0) — 칸이 있으면 바로 합치기(PR_FIXING)로, 없으면 다음 확인에서 다시. */
  | { readonly kind: 'sync'; readonly ciState: string; readonly detail: CiDetail | null }
  /** CI(또는 검사 명령)가 통과했고 리뷰할 차례다 — CI_WAIT 에 통과 상태로 머물며 칸을 기다린다(`#startNextIfIdle` 이 집는다). */
  | { readonly kind: 'review'; readonly ciState: 'success' | 'local_success'; readonly detail: CiDetail }
  | {
      readonly kind: 'stay';
      readonly ciState: string | null;
      readonly detail: CiDetail | null;
      readonly flip?: CiFlip;
      readonly alert?: string;
    };

/**
 * 병합 대기 중에 같은 head 의 CI 결과가 바뀌어 까닭을 고쳐 쓴다. `notify`: 통과·실패로 뒤집혔다 — 대기 세대를 올리고 다시 알린다
 * (앞 판정을 보고 누른 버튼·확인 카드가 나가지 않게). false 면 까닭만 고친다(도는 중·실패한 체크 이름만 바뀜).
 */
export interface CiFlip {
  readonly reason: string;
  readonly notify: boolean;
}

/** PR 에 커밋을 더하는 수정(PR_FIXING): CI 실패(`ci`) · 리뷰 지적(`review` — 그 리뷰 행) · 병합 대기에서 사람의 피드백(`human`). */
export type PrFixJob =
  { readonly kind: 'ci' } | { readonly kind: 'review'; readonly reviewId: number } | { readonly kind: 'human'; readonly feedback: string };

/** 확인하는 사이 세션이 PR 확인 상태를 벗어났다(중단·병합 뒤 정리) — 결과 없이 조용히 물러난다(N11). */
export class SessionLeftPrStage extends Error {
  constructor() {
    super('세션이 PR 확인 상태를 벗어남');
  }
}

/** 원격의 기준 브랜치를 받지 못했다 — 이번 판정을 건너뛰고 다음 확인에서 다시(N6). */
export class BaseFetchFailed extends Error {}

export const PFX = '[이슈] ';

/** PR 의 대상(기준) 브랜치 — 푸시가 `base_branch` 를 정한다. 모르면 빈 글. */
export function prBaseOf(s: Pick<IssueSession, 'baseBranch' | 'defaultBranch'>): string {
  return s.baseBranch ?? s.defaultBranch ?? '';
}

/** 병합 시도 기록 셋(`merge_attempt_sha`·`_at`·`_kind`)을 함께 지운다(계획 9-5 — 저장은 부르는 쪽이). */
export function clearAttempt(s: IssueSession): void {
  s.mergeAttemptSha = null;
  s.mergeAttemptAt = null;
  s.mergeAttemptKind = null;
}

/** 봇이 이 PR 에 푸시한 SHA 들(`pushed_shas` JSON 배열). 읽지 못하면 빈 목록. */
export function pushedOf(s: Pick<IssueSession, 'pushedShas'>): string[] {
  try {
    const v: unknown = JSON.parse(s.pushedShas);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** `■ 코드 수정 완료 · 12턴 · 도구 30회 · 토큰 in=… out=… · 95s`. **화면이 읽는 고정 형식**이다. */
export function doneLine(label: string, r: RunResult, withTools: boolean): string {
  const tools = withTools ? ` · 도구 ${r.toolCalls}회` : '';
  const done = withTools ? `${label} 완료` : label;
  return `■ ${done} · ${r.turns}턴${tools} · ${tokensText(r)} · ${Math.floor(r.elapsedMs / 1000)}s${r.error ? ' · 오류' : ''}`;
}

export function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
