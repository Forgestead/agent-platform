import type { CiDetail } from '../api/agent.ts';
import { shortSha } from './pr-reasons.ts';

/** 병합 대기 알림 글(CI 줄, 까닭, 답 안내). */

/** 병합 대기 알림에 싣는 것. */
export interface MergeWaitInfo {
  /** `group/repo#12` */
  readonly ref: string;
  readonly title: string | null;
  /** 까닭(`REASON_*`·`reason*()`) */
  readonly reason: string;
  readonly prUrl: string | null;
  /** 보여 주는 PR head(전체 SHA) */
  readonly headSha: string | null;
  /** PR 의 대상 브랜치 */
  readonly base: string | null;
  /** GitHub `mergeStateStatus`(CLEAN·BLOCKED·DIRTY …) */
  readonly mergeState: string | null;
  /** CI 한 줄(`ciLine`) — 없으면 싣지 않는다 */
  readonly ci?: string | null;
  /** 첫 줄 바로 아래에 싣는 덧붙임(까닭은 그대로인데 다시 알리는 이유 — `ciTurnedFailedNote`). 없으면 싣지 않는다 */
  readonly note?: string | null;
  /** 남은 리뷰 지적의 줄(`review.ts` 의 `openReviewLines`). 덧붙임 다음, 관문 앞에 싣는다 */
  readonly review?: readonly string[];
  /**
   * 자동 병합 관문의 줄(`merge-gate-text.ts` 의 `gateLines` — 이 head 의 평가일 때만). 덧붙임 다음에 싣는다 — 항목 이름·detail 을
   * 첫 줄에 넣지 않는다(첫 줄의 「실패」·「중단」 같은 낱말이 알림 수준을 바꾼다). 없으면 싣지 않는다
   */
  readonly gate?: readonly string[] | null;
  readonly port: number;
  readonly sessionId: number;
}

/**
 * 병합 대기 알림·카드의 CI 한 줄(I2): **보여 주는 head 의 체크만** 센다 — 기록이 다른 head 의 것이면 「아직 없음」이라 적는다
 * (앞 head 의 통과를 새 head 옆에 보이지 않게). 체크가 없으면 로컬 검사 결과, 그것도 없으면 「체크 없음」.
 */
export function ciLine(detail: Pick<CiDetail, 'headSha' | 'checks' | 'local'> | null, headSha: string | null): string {
  if (detail === null || headSha === null || detail.headSha !== headSha) {
    return `CI: 이 커밋(${shortSha(headSha)})의 결과 아직 없음`;
  }
  const count = (outcome: string): number => detail.checks.filter((c) => c.outcome === outcome).length;
  const parts = (
    [
      ['통과', count('pass')],
      ['진행 중', count('pending')],
      ['실패', count('fail')],
    ] as const
  )
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${label} ${n}`);
  if (parts.length > 0) {
    return `CI: ${parts.join(' · ')}`;
  }
  if (detail.local !== null) {
    return `CI 없음 — 검사 명령 ${detail.local.ok ? '통과' : '실패'}: ${detail.local.command}`;
  }
  return 'CI: 체크 없음';
}

/**
 * 병합 대기 알림. 첫 줄 `병합 대기 <ref>: <까닭>`(알림함 수준 wait — `issueLevel` 이 맨 앞에서 가른다).
 * 보호 규칙이 막으면(BLOCKED) GitHub 에서 직접 병합하라고, 충돌(DIRTY)이 남았으면 봇의 합치기를 다 썼다고 적는다(정한 것 (d)·(bi)).
 */
export function mergeWaitText(i: MergeWaitInfo): string {
  const lines = [`병합 대기 ${i.ref}: ${i.reason}`];
  if (i.note != null && i.note !== '') {
    lines.push(i.note);
  }
  lines.push(...(i.review ?? []));
  if (i.gate != null) {
    lines.push(...i.gate.filter((line) => line !== ''));
  }
  if (i.title !== null) {
    lines.push(`제목: ${i.title}`);
  }
  if (i.prUrl !== null) {
    lines.push(`PR: ${i.prUrl} (head ${shortSha(i.headSha)} → ${i.base ?? '?'})`);
  }
  if (i.ci != null && i.ci !== '') {
    lines.push(i.ci);
  }
  if (i.mergeState === 'BLOCKED') {
    lines.push('GitHub 규칙이 병합을 막고 있습니다(승인 필요 등) — GitHub에서 직접 병합하세요. 병합되면 확인이 알아채고 정리합니다.');
  } else if (i.mergeState === 'DIRTY') {
    lines.push(
      '봇의 기준 브랜치 합치기를 다 썼거나 꺼져 있습니다 — 충돌은 GitHub에서 풀어 주세요(「피드백」으로 수정을 시킬 수는 있습니다).',
    );
  }
  lines.push(`👉 화면에서 「병합」 버튼 / 고칠 내용을 답변으로 / 「중단」: http://localhost:${i.port}/agent#s=${i.sessionId}`);
  return lines.join('\n');
}
