/** 이슈 자동화의 `bot_setting` 키. */

/**
 * 이슈 자동화(설정 → 이슈 자동화). `bot_setting` 에만 둔다 — `.env` 키는 없고 기본값은 이 파일에 있다(§6-3).
 * 판정할 때마다 읽는다(저장하면 다음 판정부터).
 *
 * - PR 전 두 확인의 자동 통과: 값이 'true' 일 때만 켜짐이다. 없거나 다른 글이면 꺼짐이라, 업그레이드한 설치는 지금처럼 매번 확인을 기다린다.
 * - PR 뒤 자동화(3.5.0): 켜면 PR 을 올린 뒤 끝내지 않고 CI 를 지켜본다(실패하면 고쳐 푸시, 통과하면 병합 대기). 기본 꺼짐이라
 *   업그레이드한 설치는 지금처럼 Draft PR 을 올리고 끝낸다. CI 대기 상한·CI 수정 반복 상한·병합 뒤 브랜치 지우기가 함께 있다.
 * - PR 리뷰(3.6.0): PR 뒤 자동화를 켠 세션은 CI 가 통과하면 리뷰를 돌린다. 수준(off·low·medium, 기본 low)과 리뷰 지적 수정 반복 상한.
 *   구성 묶음에는 넣지 않는다.
 * - 자동 병합 관문(3.7.0): 모드(off·observe·on, 기본 observe — 평가만 하고 병합하지 않는다)·하루 상한·변경 크기 상한·위험 경로·멈춘 저장소.
 *   화면에서만 바꾸고(`fromPage`) 구성 묶음에는 넣지 않는다.
 */
export const KEY_AUTO_DESIGN = 'issue_auto_design';

export const KEY_AUTO_REVIEW = 'issue_auto_review';

export const KEY_PR_AUTOMATION = 'issue_pr_automation';

export const KEY_CI_TIMEOUT_MIN = 'issue_ci_timeout_min';

export const KEY_CI_FIX_MAX = 'issue_ci_fix_max';

export const KEY_DELETE_BRANCH = 'issue_delete_branch';

export const KEY_REVIEW_LEVEL = 'issue_review_level';

export const KEY_REVIEW_FIX_MAX = 'issue_review_fix_max';

export const KEY_SYNC_MAX = 'issue_sync_max';

export const KEY_AUTO_MERGE = 'issue_auto_merge';

export const KEY_MERGE_DAILY_CAP = 'issue_merge_daily_cap';

export const KEY_MAX_DIFF_LINES = 'issue_max_diff_lines';

export const KEY_MAX_DIFF_FILES = 'issue_max_diff_files';

export const KEY_RISK_PATHS = 'issue_risk_paths';

export const KEY_AUTO_MERGE_PAUSED = 'issue_auto_merge_paused';

/** 자동 병합 관문을 약하게 만든 마지막 시각(밀리초 글). 그 전에 PR 을 올린 세션은 관문 1 에서 걸린다 */
export const KEY_MERGE_POLICY_AT = 'issue_merge_policy_at';
