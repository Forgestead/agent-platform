import { abbreviate, sectionBody } from './text-util.ts';

/** PR 뒤 자동화(3.5.0~)의 순수 함수: 병합 대기 까닭과 그 판별. */

// ---------------------------------------------------------------- PR 뒤(3.5.0): 답변 낱말 · 병합 대기 까닭 · 알림 글

/** 화면·알림에 보이는 짧은 SHA(앞 7자). 없으면 빈 글. */
export function shortSha(sha: string | null | undefined): string {
  return (sha ?? '').slice(0, 7);
}

/** 수정 세션 결과의 `## 반박` 절(고치지 않은 까닭). 제목이 없거나, 비었거나, 「없음」이면 null. */
export function rebuttalOf(text: string | null | undefined): string | null {
  if (text == null) {
    return null;
  }
  const body = sectionBody(text, '반박'); // section() 은 제목이 없으면 글 전체를 돌려준다 — 그것으로 판정하지 않는다
  return body === null || body === '' || /^[-\s.]*없음[.\s]*$/.test(body) ? null : body;
}

// 병합 대기(MERGE_WAIT)의 까닭 — `issue_session.wait_reason` 에 저장하고 알림 첫 줄·화면·재촉이 다시 쓴다(정한 것 (a))
/** CI 는 통과했고 리뷰 수준이 꺼져 있다(설정 → 이슈 자동화). */
export const REASON_REVIEW_OFF = 'CI 통과 — 리뷰 꺼짐, 사람 확인';
export const REASON_NO_CHECKS = '기계로 확인할 수 없음(CI도 검사 명령도 없음)';
export const REASON_NO_RUN = 'CI가 돌지 않음(10분 안에 체크가 생기지 않음)';
export const REASON_DIRTY = '충돌 — 기준 브랜치와 겹칩니다. GitHub에서 해결해 주세요';

// ---- 기준 브랜치 합치기(3.9.0 — BEHIND 따라잡기·충돌 해결)

/** 합치기 상한을 다 썼다(0 이면 꺼짐). `behind` 면 뒤처짐, 아니면 충돌. */
export function reasonSyncMax(max: number, behind: boolean): string {
  const what = behind ? '기준 브랜치보다 뒤처짐' : '충돌 — 기준 브랜치와 겹칩니다';
  return max === 0
    ? `${what}(봇의 기준 브랜치 합치기 꺼짐) — GitHub에서 해결해 주세요`
    : `${what}(기준 브랜치 합치기 ${max}회를 다 씀) — GitHub에서 해결해 주세요`;
}

/** 수정 세션이 충돌을 풀었는데 표시가 남았다 — 합치기 상태와 변경을 작업트리에 둔다. */
export function reasonConflictLeft(paths: readonly string[]): string {
  return `충돌 표시가 남음(${listUpTo5(paths)}) — 변경은 작업트리에 남김, 사람 확인`;
}

/** 수정 세션이 충돌을 풀지 않고 까닭을 적었다. */
export function reasonConflictRebuttal(why: string): string {
  return `충돌을 풀지 못함: ${abbreviate(why.replace(/\s+/g, ' ').trim(), 200)} — 사람 확인`;
}

/** 병합 커밋을 올리지 못했다 — 병합 커밋은 버린다(풀면 기준 브랜치의 변경이 안 올린 변경으로 남는다). */
export function reasonSyncPushFailed(message: string): string {
  return `푸시 실패: ${abbreviate(message, 200)} — 기준 브랜치를 합친 커밋은 버림`;
}

/** 기준 브랜치를 합치는 git 이 충돌이 아닌 까닭으로 멈췄다. */
export function reasonMergeBaseFailed(message: string): string {
  return `기준 브랜치를 합치지 못함: ${abbreviate(message, 200)} — 사람 확인`;
}
export const REASON_AUTOMATION_OFF = 'PR 뒤 자동화 꺼짐';
export const REASON_LOCAL_REVIEW_OFF = '검사 명령 통과(CI 없음) — 리뷰 꺼짐, 사람 확인';
/** CI 와 리뷰가 모두 통과했는데 자동 병합 모드가 꺼져 있다(설정 → 이슈 자동화) — 병합은 사람이 한다. */
export const REASON_REVIEW_PASSED = 'CI·리뷰 통과 — 자동 병합 꺼짐, 사람 확인';
export const REASON_LOCAL_REVIEW_PASSED = '검사 명령·리뷰 통과(CI 없음) — 자동 병합 꺼짐, 사람 확인';

// 자동 병합 관문(3.7.0)의 까닭. 앞머리는 CI(또는 검사 명령)·리뷰 통과와 같다 — 첫 줄에는 걸린 항목 이름만 싣고 detail 은 알림 둘째 줄부터.
const PASSED_HEAD = 'CI·리뷰 통과';
const LOCAL_PASSED_HEAD = '검사 명령·리뷰 통과(CI 없음)';
const OBSERVE_MID = ' — 관찰 모드:';
const HELD_MID = ' — 자동 병합 보류(';
const AUTO_TRIED_MID = ' — 자동 병합을 시도한 커밋';
/** 관찰 모드(observe): 관문을 모두 지났다 — 자동이었다면 병합했을 것, 병합은 사람이 한다. */
export const REASON_OBSERVE_WOULD_MERGE = `${PASSED_HEAD}${OBSERVE_MID} 자동이었다면 병합, 사람 확인`;
export const REASON_LOCAL_OBSERVE_WOULD_MERGE = `${LOCAL_PASSED_HEAD}${OBSERVE_MID} 자동이었다면 병합, 사람 확인`;

/** 관찰 모드(observe): 관문의 항목(`names` — 항목 이름)에 걸렸다 — 자동이었다면 보류했을 것. */
export function reasonObserveHold(names: readonly string[], local = false): string {
  return `${local ? LOCAL_PASSED_HEAD : PASSED_HEAD}${OBSERVE_MID} 자동이었다면 보류(${listUpTo5(names)}), 사람 확인`;
}

/** 자동 병합 모드(on)인데 관문의 항목(`names`)에 걸렸다 — 병합하지 않고 사람에게. 관문 평가 오류·요청 직전 설정 변경도 이 꼴. */
export function reasonGateHeld(names: readonly string[], local = false): string {
  return `${local ? LOCAL_PASSED_HEAD : PASSED_HEAD}${HELD_MID}${listUpTo5(names)}), 사람 확인`;
}

/**
 * 봇이 자동 병합을 시도한 커밋이다(결과를 모른 채 CI 확인으로 돌아왔다 — 시도 기록의 종류가 auto). 다시 자동 병합하지 않는다
 * (`REASON_TRIED_PASSED` 와 같은 까닭 — 시도 기록이 지금 head 인 동안 리뷰·자동 수정·자동 병합을 하지 않는다).
 */
export const REASON_AUTO_TRIED_PASSED = `CI 통과${AUTO_TRIED_MID}이라 다시 하지 않음, 사람 확인`;
export const REASON_LOCAL_AUTO_TRIED_PASSED = `검사 명령 통과(CI 없음)${AUTO_TRIED_MID}이라 다시 하지 않음, 사람 확인`;
/** 자동 병합 요청의 응답을 받지 못했다(5xx·연결 끊김) — 시도 기록을 두고 사람에게, 병합됐는지는 다음 확인이 본다. */
export const REASON_AUTO_MERGE_UNKNOWN = '자동 병합의 결과를 모름 — 사람 확인';
/** 자동 병합 요청을 GitHub 이 409(head 가 바뀜)로 거부했다 — 다른 커밋이 들어왔으니 사람에게. */
export const REASON_AUTO_MERGE_HEAD = '자동 병합 직전에 PR이 바뀜 — 사람 확인';

/** 자동 병합 요청을 GitHub 이 거부했다(405·422·403 …). 다른 방식으로 다시 시도하지 않는다. */
export function reasonAutoMergeFailed(status: number, message: string): string {
  const detail = message.trim() === '' ? '' : `: ${abbreviate(message, 200)}`;
  return `자동 병합을 GitHub이 거부함(${status}${detail}) — 사람 확인${status === 405 ? '(병합 방식·브랜치 보호·승인 조건)' : ''}`;
}

/** 자동 병합 처리 중 예상하지 못한 오류 — MERGING 에 갇히지 않게 병합 대기로. 요청이 나갔는지 모르니 다음 확인이 병합 여부를 본다. */
export function reasonAutoMergeError(message: string): string {
  return `자동 병합 처리 중 오류: ${abbreviate(message, 200)} — 사람 확인(병합됐는지는 다음 확인이 봅니다)`;
}

const BOT_HEAD_HEAD = '봇의 커밋(';
/**
 * 병합 대기 중에 PR head 가 봇이 기록만 하고 head 로 옮기지 못한 커밋(푸시 직후 재기동 등 — `pushed_shas` 에서 지금 head 보다 뒤)이다.
 * head 를 옮기고 그 커밋의 CI 를 처음부터 본다(CI 까닭 — 결과가 나오면 고쳐 쓴다).
 */
export function reasonBotHeadMoved(sha: string): string {
  return `${BOT_HEAD_HEAD}${shortSha(sha)})이 올라가 있음 — CI를 다시 봅니다`;
}
/**
 * 병합 대기 중에 같은 head 의 CI 가 통과로 읽혔다(실패·도는 중·시간 초과·읽지 못함으로 알린 뒤)인데 **이 head 를 리뷰한 적이 없다** —
 * 병합 대기에서는 리뷰를 돌리지 않으니 그 사실을 글에 적는다(평소 흐름이 CI → 리뷰 → 병합 대기라 「CI 통과」만으로는 리뷰도 지난 것으로 읽힌다).
 * 이 head 의 리뷰 기록이 있으면 이 글이 아니라 그 판정의 까닭을 쓴다(`#latePassReason`).
 */
export const REASON_CI_PASSED = 'CI 통과(늦게 끝남) — 리뷰 안 함, 사람 확인';
/**
 * 사람이 「병합」을 시도한 커밋이다(응답을 받지 못해 CI 확인으로 돌아왔다 — 병합 시도 기록 `merge_attempt_sha` 가 지금 head 다).
 * 봇은 그 커밋을 리뷰하지도 고치지도 않는다: 리뷰가 지적하면 사람이 병합하려던 PR 에 봇 커밋이 붙고, GitHub 이 늦게 병합을 끝냈다면
 * 병합된 브랜치에 커밋을 더 올리게 된다. CI 가 통과한 경우의 글(실패는 `reasonTriedFailed`).
 */
export const REASON_TRIED_PASSED = 'CI 통과 — 병합을 시도한 커밋이라 자동 리뷰 안 함, 사람 확인';
export const REASON_LOCAL_TRIED_PASSED = '검사 명령 통과(CI 없음) — 병합을 시도한 커밋이라 자동 리뷰 안 함, 사람 확인';
export const REASON_REVIEW_EMPTY = '리뷰할 변경이 없음';
export const REASON_REVIEW_REPEAT = '같은 리뷰 지적에 앞서 반박함 — 사람 판단';
export const REASON_LIMIT = '사용량 한도로 멈춤';
/** 작업 중에 보낸 말(3.10.0)을 전하지 않은 채 자동 병합하지 않는다 — 병합 대기에 들어가면 피드백으로 처리된다. */
export const REASON_MESSAGE = '사용자가 보낸 말을 먼저 반영함';
export const REASON_NOTHING = '고칠 것을 찾지 못함';
export const REASON_CHECKS_FAILED = '봇 검사 실패(한 번 더 고쳐도) — 변경은 작업트리에 남김';
export const REASON_MERGE_UNKNOWN = '재시작으로 병합 결과를 모름 — 다음 확인이 병합 여부를 봅니다';

/** 목록을 다섯 개까지 쉼표로 잇고, 넘으면 「외 N개」. */
export function listUpTo5(items: readonly string[]): string {
  return items.length <= 5 ? items.join(', ') : `${items.slice(0, 5).join(', ')} 외 ${items.length - 5}개`;
}

const TIMEOUT_HEAD = 'CI 시간 초과(';
const CANCELLED_HEAD = '체크가 취소되었습니다';
const CI_CHANGED_HEAD = 'CI 결과가 바뀌었습니다';
const READ_FAILED_HEAD = 'GitHub에서 PR 상태를 읽지 못했습니다';
const CHECKS_UNREADABLE_HEAD = 'CI 결과를 읽지 못했습니다';
const TRIED_FAILED_TAIL = ' — 병합을 시도한 커밋이라 자동 수정 안 함, 사람 확인';

export function reasonTimeout(min: number): string {
  return `${TIMEOUT_HEAD}${min}분)`;
}

/** 실패한 체크가 모두 취소(CANCELLED)·낡음(STALE)이다 — 고칠 코드가 없으니 수정 회차를 쓰지 않고 사람이 다시 돌리게 한다. */
export function reasonCancelled(names: readonly string[]): string {
  return `${CANCELLED_HEAD} — 다시 돌려 주세요: ${listUpTo5(names)}`;
}

/** 병합 대기 중에 같은 head 의 CI 가 실패로 바뀌었다(늦게 끝난 작업·다시 돌린 작업) — 병합 대기는 스스로 고치지 않는다, 알리기만. */
export function reasonCiChanged(names: readonly string[]): string {
  return `${CI_CHANGED_HEAD} — 실패: ${listUpTo5(names)}`;
}

/**
 * 사람이 「병합」을 시도한 커밋의 CI(`local` 이면 검사 명령)가 실패했다 — 고치지 않고 사람에게(`REASON_TRIED_PASSED` 와 같은 까닭).
 * 실패한 체크 이름을 함께 적는다.
 */
export function reasonTriedFailed(names: readonly string[], local = false): string {
  const what = local ? '검사 명령 실패(CI 없음)' : names.length === 0 ? 'CI 실패' : `CI 실패(${listUpTo5(names)})`;
  return `${what}${TRIED_FAILED_TAIL}`;
}

/** 병합을 시도한 커밋의 CI 실패로 넘긴 까닭인가(`reasonTriedFailed`). */
export function isTriedFailedReason(reason: string | null | undefined): boolean {
  return (reason ?? '').endsWith(TRIED_FAILED_TAIL);
}

/**
 * 병합 대기 중에 같은 head 의 CI 가 실패(`cancelled` 면 취소)로 바뀌었는데 까닭은 CI 에서 나온 것이 아니다(리뷰를 건너뜀·리뷰 지적·반박·다른 커밋 …).
 * 그런 까닭의 글은 지우지 않고(사람이 불려 온 이유가 따로 있다) 알림 둘째 줄에 이 글을 실어 다시 알린다 — 대기 세대가 올라
 * 앞 알림(CI 가 통과였을 때)의 병합 버튼·확인 카드는 더 먹지 않는다.
 */
export function ciTurnedFailedNote(names: readonly string[], cancelled = false): string {
  return `⚠️ 앞 알림 뒤 CI가 ${cancelled ? '취소' : '실패'}로 바뀌었습니다: ${listUpTo5(names)}`;
}

/** 병합 대기 중에 같은 head 의 CI 가 다시 돌기 시작했다(통과·실패·시간 초과로 알린 뒤) — 끝나면 바뀐 결과를 알린다. */
export const REASON_CI_RUNNING = 'CI가 도는 중 — 끝나면 결과를 알립니다';

/** 취소·낡음 때문에 넘긴 까닭인가(`reasonCancelled`). */
export function isCancelledReason(reason: string | null | undefined): boolean {
  return (reason ?? '').startsWith(CANCELLED_HEAD);
}

/** 「통과」로 알린 까닭들 — 그 뒤 같은 head 의 CI 가 실패·도는 중으로 뒤집히면 고쳐 쓴다(리뷰 통과로 알린 것도). */
const PASSED_REASONS: readonly string[] = [
  REASON_REVIEW_OFF,
  REASON_LOCAL_REVIEW_OFF,
  REASON_REVIEW_PASSED,
  REASON_LOCAL_REVIEW_PASSED,
  REASON_CI_PASSED,
  REASON_TRIED_PASSED,
  REASON_LOCAL_TRIED_PASSED,
];

/**
 * 「통과」로 알린 까닭의 앞머리(자동 병합 관문, 3.7.0) — 걸린 항목 이름이 글에 들어가 목록으로 견줄 수 없다.
 * 관찰 모드의 두 판정·자동 병합 보류·자동 병합을 시도한 커밋.
 */
const PASSED_PREFIXES: readonly string[] = [
  `${PASSED_HEAD}${OBSERVE_MID}`,
  `${LOCAL_PASSED_HEAD}${OBSERVE_MID}`,
  `${PASSED_HEAD}${HELD_MID}`,
  `${LOCAL_PASSED_HEAD}${HELD_MID}`,
  `CI 통과${AUTO_TRIED_MID}`,
  `검사 명령 통과(CI 없음)${AUTO_TRIED_MID}`,
];

/**
 * 「통과」로 알린 까닭인가(`PASSED_REASONS`·`PASSED_PREFIXES`) — 병합 대기의 CI 재확인이 여전히 통과면 이런 까닭은 그대로 둔다
 * (「관찰 모드: 자동이었다면 병합」이 「CI 통과(늦게 끝남)」으로 덮이지 않게).
 */
export function isPassedReason(reason: string | null | undefined): boolean {
  const r = reason ?? '';
  return PASSED_REASONS.includes(r) || PASSED_PREFIXES.some((head) => r.startsWith(head));
}

/**
 * 병합 대기의 까닭이 CI 결과(또는 그것을 읽지 못함)에서 나온 것인가 — 병합 대기 중에 같은 head 의 CI 결과가 바뀌면 이런 까닭만 고쳐 쓴다.
 * 다른 커밋·반박·병합 실패·자동 수정 상한·리뷰를 건너뜀·리뷰 지적 같은 까닭은 CI 가 바뀌어도 글을 그대로 둔다(사람이 불려 온 이유가 따로 있다)
 * — 다만 CI 가 실패로 바뀌면 그 까닭 그대로 한 번 다시 알린다(`ciTurnedFailedNote`).
 * 통과 계열(`PASSED_REASONS`)은 CI 까닭이다: 통과로 알린 뒤 늦게 끝난 작업이 실패하면 다시 알려야 한다 — 다만 판정이 여전히 통과면
 * 부르는 쪽(`#mergeWaitCi`)이 까닭을 그대로 둔다(「CI·리뷰 통과」가 「CI 통과」로 덮이지 않게 — `isPassedReason`).
 */
export function isCiReason(reason: string | null | undefined): boolean {
  // 3.14.0 전에 저장한 까닭은 조사를 띄어 썼다(「CI 가 도는 중」, 「GitHub 에서 …」)
  const r = (reason ?? '').replace(/^(CI|GitHub) (가|에서) /, '$1$2 ');
  return (
    isPassedReason(r) ||
    r === REASON_NO_RUN ||
    r === REASON_CI_RUNNING ||
    isTriedFailedReason(r) ||
    [TIMEOUT_HEAD, CANCELLED_HEAD, CI_CHANGED_HEAD, READ_FAILED_HEAD, CHECKS_UNREADABLE_HEAD, BOT_HEAD_HEAD].some((head) =>
      r.startsWith(head),
    )
  );
}

/**
 * CI 가 없어 돌리려던 검사 명령이 시작조차 못 했다(셸을 띄우지 못함 — 검사의 「실행 불가 — 건너뜀」). 통과도 실패도 아니니
 * 수정 회차를 쓰지 않고 사람에게(고칠 코드가 아니라 실행 환경의 문제다).
 */
export function reasonLocalNotRun(output: string): string {
  // 검사가 붙인 「— 건너뜀」은 떼어 낸다(세션은 사람을 기다리는데 흐름을 건너뛴 것처럼 읽힌다)
  const why = (output.trim().split('\n')[0] ?? '').replace(/\s*—\s*건너뜀\s*$/, '');
  return `검사 명령을 실행하지 못함${why === '' ? '' : ` — ${why.length > 160 ? `${why.slice(0, 160)}…` : why}`}`;
}

export function reasonFixMax(max: number): string {
  return `CI 실패 — 자동 수정 ${max}회를 다 씀`;
}

export function reasonForeign(sha: string): string {
  return `다른 커밋이 들어옴(${shortSha(sha)}) — 받아들일지 정해 주세요`;
}

export function reasonRebuttal(text: string): string {
  return `수정 세션이 고치지 않음(반박): ${abbreviate(text, 300)}`;
}

/**
 * 반박인데 작업트리에 앞 회차의 안 올린 변경이 남아 있다: 세션이 이번 회차에 아무것도 바꾸지 않고 고치지 않은 까닭을 적었으므로
 * 그 변경을 「반영」으로 올리지 않았다 — 남아 있다는 것을 까닭에 덧붙인다.
 */
export function reasonRebuttalLeft(text: string, local: readonly string[]): string {
  return `${reasonRebuttal(text)} — 앞 회차의 안 올린 변경은 올리지 않고 작업트리에 남김: ${listUpTo5(local)}`;
}

/**
 * PR 수정 프롬프트에 덧붙이는 안내: 작업트리에 앞 회차가 올리지 못한 변경이 남아 있다. 봇은 세션이 이번 회차에 아무것도 바꾸지 않고
 * `## 반박` 을 적었을 때만 그 변경을 올리지 않는다 — 「이어서 진행」·「다시 올려 줘」는 반박 없이 끝내야 올라간다.
 */
export function leftoverNote(local: readonly string[]): string {
  return (
    `\n\n참고: 작업트리에 앞 회차에서 올리지 못한 변경(${listUpTo5(local)})이 남아 있습니다. ` +
    '이번 요청이 그 변경을 이어서 마무리하거나 그대로 올리라는 것이면 `## 반박`을 「없음」으로 두세요 — 봇이 남은 변경까지 커밋·푸시합니다. ' +
    '질문에 답하기만 하거나 그 변경을 올리면 안 될 때만 `## 반박`에 답·까닭을 적으세요 — 그러면 봇은 아무것도 올리지 않습니다.'
  );
}

export function reasonRestart(local: readonly string[]): string {
  return local.length === 0 ? '재시작으로 수정이 끊김' : `재시작으로 수정이 끊김 — 안 올린 변경: ${listUpTo5(local)}`;
}

export function reasonFixFailed(message: string): string {
  return `수정 세션 실패: ${abbreviate(message, 200)} — 변경은 작업트리에 남김`;
}

export function reasonPushFailed(message: string): string {
  return `푸시 실패: ${abbreviate(message, 200)} — 커밋을 풀어 변경을 작업트리에 남김`;
}

/** PR 수정의 커밋을 만들지 못함(훅·git 오류) — 푸시는 하지 않았고 변경은 작업트리에 있다(PR #33 리뷰: 푸시 실패로 적지 않는다). */
export function reasonCommitFailed(message: string): string {
  return `커밋 실패: ${abbreviate(message, 200)} — 올리지 않음, 변경은 작업트리에 남김`;
}

export function reasonSyncFailed(local: readonly string[]): string {
  return `원격과 맞추지 못함${local.length === 0 ? '' : `(안 올린 변경: ${listUpTo5(local)})`} — 「피드백」으로 다시 시키거나 중단하세요`;
}

/**
 * GitHub 이 돌려준 PR head 가 봇이 앞에 올린 커밋(또는 빈 값)에 10분 넘게 머묾(I1) — 새 푸시가 반영되지 않았거나 누가 되돌렸다.
 * 그동안은 그 head 의 체크로 판정하지 않는다(앞 커밋의 결과를 새 head 에 붙이지 않게).
 */
export function reasonHeadBehind(sha: string): string {
  return sha === ''
    ? 'PR head를 읽지 못함 — GitHub에서 PR을 확인하세요'
    : `PR head가 봇의 앞 커밋(${shortSha(sha)})에 머묾 — 새 푸시가 반영되지 않았거나 되돌려졌는지 GitHub에서 확인하세요`;
}

/** PR 확인(판정·로컬 검사 준비) 중 예외(I4) — CI_WAIT 에 머물지 않고 사람에게. 글은 오류 글 앞부분(토큰은 부르는 쪽이 이미 뺐다). */
export function reasonCheckError(message: string): string {
  return `확인 중 오류: ${abbreviate(message, 200)} — 사람이 확인해 주세요`;
}

/**
 * PR 상태 읽기(GitHub)가 CI 상한 넘게 계속 실패했다 — 토큰 만료·회수, 저장소 이름 바뀜 등. CI_WAIT 에 조용히 남지 않게 사람에게.
 * 글은 오류 글 앞부분(토큰은 GitHub 계층이 이미 뺐다).
 */
export function reasonReadFailed(message: string): string {
  return `${READ_FAILED_HEAD}: ${abbreviate(message, 200)}`;
}

/** PR 은 읽혔는데 체크(CI 결과)만 읽지 못하는 응답이 10분 넘게 이어졌다 — 그 응답으로 통과·실패를 판정하지 않는다. */
export function reasonChecksUnreadable(message: string): string {
  return `${CHECKS_UNREADABLE_HEAD}(토큰 권한을 확인하세요): ${abbreviate(message, 200)}`;
}

export function reasonWorktree(message: string): string {
  return `작업트리를 다시 만들지 못함: ${abbreviate(message, 200)}`;
}

/**
 * 병합 API 가 거부했다(405·422·403 …). GitHub 의 문구(토큰을 가린 것)를 함께 싣는다. 다른 방식으로 저절로 다시 시도하지 않는다(정한 것 (j)).
 * 405 는 병합 방식만이 아니라 브랜치 보호·승인 조건으로도 난다(「Pull Request is not mergeable」) — 셋을 함께 안내한다(N3).
 */
export function reasonMergeFailed(status: number, message: string): string {
  const detail = message.trim() === '' ? '' : `: ${abbreviate(message, 200)}`;
  return `병합 실패(${status})${detail}${status === 405 ? ' — 병합 방식(설정 → 대상 프로젝트)·브랜치 보호·승인 조건을 확인하세요' : ''}`;
}

/** 병합 처리 중 예상하지 못한 오류 — 병합 호출이 나갔는지 모르니 다음 확인에 맡긴다. */
export function reasonMergeError(message: string): string {
  return `병합 처리 중 오류: ${abbreviate(message, 200)} — 병합됐는지 다음 확인이 봅니다`;
}
