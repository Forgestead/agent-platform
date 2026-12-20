import type { CiDetail } from '../api/agent.ts';
import { cancelledOnly, type PullStatus, rollupVerdict } from './ci.ts';
import type { PrContext } from './pr-context.ts';
import type { PrOutcome } from './pr-shared.ts';
import type { IssueSession } from './session.ts';
import {
  ciTurnedFailedNote,
  isCancelledReason,
  isCiReason,
  isPassedReason,
  isTriedFailedReason,
  REASON_CI_PASSED,
  REASON_CI_RUNNING,
  reasonCancelled,
  reasonCiChanged,
  reasonTriedFailed,
} from './texts.ts';

/** 병합 대기에서 지금 체크로 다시 정하는 CI 표시(`ci_state`). 로컬 검사 판정(local_*)·「확인할 수 없음」(none)·비어 있음(다른 커밋)은 그대로 둔다. */
// `stay` 의 `alert`: 병합 대기의 까닭이 CI 에서 나온 것이 아닌데(리뷰를 건너뜀·리뷰 지적·반박 …) 같은 head 의 CI 가 실패로 바뀌었다 — 까닭 글은
// 그대로 두고, 대기 세대를 올려 이 글을 알림 둘째 줄에 실어 한 번 다시 알린다(앞 알림의 병합 버튼·확인 카드가 먹지 않게).

const REDERIVED_CI_STATES: readonly string[] = ['success', 'failure', 'pending', 'timeout', 'no_run'];

/**
 * 병합 대기의 확인(같은 head): 지금 체크로 CI 표시를 다시 정한다 — 「CI 통과」로 알린 뒤 늦게 끝난 작업이 실패해도(뒤 작업의 체크는
 * 앞 작업이 끝난 뒤에야 생긴다) 화면이 「CI 통과」로 남지 않게. 수정을 시작하거나 병합 대기를 떠나지는 않는다(사람이 불려 와 있다).
 * - 표시: 통과 → success, 실패 → failure, 도는 중 → pending(시간 초과로 넘긴 것은 timeout 그대로), 체크 없음 → 그대로.
 * - 까닭이 CI 에서 나온 것이면(`isCiReason`) 바뀐 결과로 고쳐 쓴다(`flip`). 다른 까닭(다른 커밋·반박·리뷰를 건너뜀·리뷰 지적 …)은 글을 그대로 둔다
 *   — 다만 CI 가 통과에서 실패로 뒤집혔으면(통과 → 실패, 통과 → 다시 도는 중 → 실패) 까닭 그대로 대기 세대를 올려 한 번 다시 알린다(`alert`):
 *   「CI 통과」가 실린 앞 알림의 병합 버튼·확인 카드가 실패한 PR 을 병합하지 않게. 통과한 적 없이 도는 중 → 실패(충돌로 넘어온 세션 등)와
 *   이미 실패인 표시(같은 실패·이름만 바뀜)는 조용히 둔다.
 * - 판정이 통과이고 까닭이 「통과로 알린 까닭」(`isPassedReason`)이면 그대로 둔다 — 「CI·리뷰 통과」·「리뷰 꺼짐」이 덮이지 않게.
 *   그 밖의 CI 까닭(실패·도는 중·시간 초과·읽지 못함)이 통과로 읽혔으면 고쳐 쓰고 알린다(`latePassReason`) — 표시가 이미 success 여도:
 *   통과 상태로 리뷰 차례를 기다리던 세션이 「체크/상태를 읽지 못함」으로 병합 대기에 왔다가 다시 읽힌 경우다(그대로 두면 「읽지 못했습니다」가
 *   영영 남는다). 리뷰는 다시 돌리지 않는다(사람이 불려 와 있다).
 */
export function mergeWaitCi(c: PrContext, s: IssueSession, st: PullStatus, detail: CiDetail): PrOutcome {
  if (s.ciState === null || !REDERIVED_CI_STATES.includes(s.ciState)) {
    return { kind: 'stay', ciState: s.ciState, detail };
  }
  const verdict = rollupVerdict(st.checks, detail.presence?.kind === 'required' ? detail.presence.names : [], st.truncated);
  let ciState: string;
  let reason: string | null;
  switch (verdict.kind) {
    case 'none':
      return { kind: 'stay', ciState: s.ciState, detail };
    case 'success':
      ciState = 'success';
      reason = isPassedReason(s.waitReason) ? null : latePassReason(c, s);
      break;
    case 'failure': {
      const names = verdict.failed.map((c) => c.name);
      ciState = 'failure';
      // 병합을 시도한 커밋의 실패로 넘긴 까닭은 그 꼴을 둔다(실패한 체크 이름만 지금 것으로) — 10분 뒤 「CI 결과가 바뀌었습니다」로 덮이지 않게
      reason = cancelledOnly(verdict.failed)
        ? reasonCancelled(names)
        : isTriedFailedReason(s.waitReason)
          ? reasonTriedFailed(names)
          : reasonCiChanged(names);
      break;
    }
    case 'pending':
      ciState = s.ciState === 'timeout' ? 'timeout' : 'pending';
      reason = ciState === 'timeout' ? null : REASON_CI_RUNNING;
      break;
  }
  const from = s.waitReason;
  if (reason === null || reason === from) {
    return { kind: 'stay', ciState, detail };
  }
  if (!isCiReason(from)) {
    const wasPassing = s.ciState === 'success' || (s.ciState === 'pending' && c.rerunAfterPass.get(s.id) === s.headSha);
    if (verdict.kind === 'failure' && wasPassing) {
      return {
        kind: 'stay',
        ciState,
        detail,
        alert: ciTurnedFailedNote(
          verdict.failed.map((c) => c.name),
          cancelledOnly(verdict.failed),
        ),
      };
    }
    return { kind: 'stay', ciState, detail };
  }
  // 통과로 고쳐 쓰는 것은 늘 알린다(통과가 아닌 까닭으로 불려 온 사람에게 새 소식이다 — 표시가 이미 success 였어도).
  // 실패한 체크의 이름만 바뀐 것은 조용히 고친다 — 실패로 뒤집혔거나 취소 ↔ 진짜 실패가 바뀌었을 때만 다시 알린다
  const notify =
    ciState === 'success' || (ciState === 'failure' && (ciState !== s.ciState || isCancelledReason(from) !== isCancelledReason(reason)));
  return { kind: 'stay', ciState, detail, flip: { reason, notify } };
}

/**
 * 병합 대기 중에 같은 head 의 CI 가 통과로 읽혔을 때의 까닭. 리뷰는 다시 돌리지 않으므로, 이 head 를 리뷰했으면 그 판정의 까닭
 * (「CI·리뷰 통과」·「리뷰 지적 n건 — 이미 리뷰한 커밋」 …)을, 리뷰한 적이 없으면 그렇다고 적은 「CI 통과(늦게 끝남) — 리뷰 안 함」을 쓴다.
 */
function latePassReason(c: PrContext, s: IssueSession): string {
  return c.policy.reviewedReason(s, false) ?? REASON_CI_PASSED;
}
