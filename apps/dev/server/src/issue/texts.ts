import {
  ANALYZING,
  CI_WAIT,
  DESIGN_WAIT,
  FIXING,
  type IssueSession,
  MERGE_WAIT,
  MERGING,
  NEW,
  PR_FIXING,
  PR_REVIEWING,
  PREPARING,
  PUSHING,
  READY,
  REVIEW_WAIT,
  sessionRef,
  VERIFYING,
} from './session.ts';
import { norm } from './text-util.ts';

/**
 * 이슈 에이전트의 순수 함수 모음(상태·의존성 없음): 답변 해석, 작업 유형·커밋 제목 규칙,
 * 보고서 절 추출, 참고 저장소 표기 해석, 글 도우미.
 */

/** 스캔 라벨이 설정돼 있는지. 비면 열린 이슈 전부가 대상이 되므로 스캔하지 않는다. */
export function hasScanLabel(label: string | null | undefined): boolean {
  return label != null && label.trim() !== '';
}

export const APPROVE: ReadonlySet<string> = new Set([
  '진행',
  '진행해',
  '진행해줘',
  '진행해주세요',
  '진행하자',
  '진행할게',
  '승인',
  '승인해',
  '승인해줘',
  '승인합니다',
  'ok',
  'okay',
  '네',
  '예',
  '응',
  '좋아',
  '좋아요',
  '좋습니다',
  'go',
  '확인',
  '그대로',
  '그대로진행',
  '그대로진행해',
  'yes',
  'y',
  'lgtm',
  'ㅇㅋ',
  'ㄱㄱ',
  '고',
  '푸시',
  '푸시해',
  '푸쉬',
  '커밋',
  '커밋해',
  '적용',
  '적용해',
  '반영',
  '반영해',
]);
export const ABORT: ReadonlySet<string> = new Set([
  '중단',
  '중단해',
  '취소',
  '취소해',
  '보류',
  '보류해',
  '스킵',
  'skip',
  'stop',
  '그만',
  '중지',
  '패스',
  'pass',
  '안해',
  '하지마',
  '하지마세요',
  'abort',
  'cancel',
]);
export const STATUS: ReadonlySet<string> = new Set(['상태', 'status', '진행상황', '현황']);
export const DIFF: ReadonlySet<string> = new Set(['diff', '디프', '변경내용', '변경내용보여줘', '코드보여줘', 'diff보여줘']);
/** 병합 대기에서만 먹는 낱말(정한 것 (k)). APPROVE(진행·네·확인)는 병합으로 읽지 않는다(§1-4). */
export const MERGE: ReadonlySet<string> = new Set(['병합', '머지', 'merge']);
/** 피드백이라고 밝혀 쓸 때 붙이는 접두어(「검증만 다시」 같은 글도 피드백으로 읽는다). */
const FEEDBACK_PREFIX: readonly string[] = ['피드백:', '피드백 :', '피드백：', '피드백 ', 'fb:', 'fb ', 'feedback:', 'feedback '];

/** 리뷰 대기에서 코드 수정 없이 검증(플랫폼 검사 + 독립 리뷰)만 다시 돌리는 명령. 「검증만 한번 더 부탁해」 같은 문장도 받는다. */
const VERIFY_ONLY = /(재검증|검증|verify|recheck|리뷰만)/;
const CHANGE_WORDS = /(수정|고쳐|고치|바꿔|바꾸|변경|추가|삭제|제거|구현|반영|적용|리팩터|리팩토|rename|fix|change|add|remove)/;
/** 잘못된 것을 짚는 말. 「검증 로직이 틀렸어요」「입력값 검증이 빠졌어요」는 검증을 다시 돌려 달라는 말이 아니라 피드백이다. */
const COMPLAINT_WORDS =
  /(틀렸|틀린|틀림|빠졌|빠진|빠져|누락|잘못|오류|에러|버그|문제|이상하|이상해|안\s?돼|안\s?됨|안\s?되|없어|없네|없다|없음|왜|wrong|missing|bug|error|broken)/;

/**
 * 「검증만 한번 더」「재검증」처럼 검증 재실행만 바라는 짧은 문장인지. 수정을 뜻하는 말이나 잘못을 짚는 말이 섞이면 피드백이고,
 * 「피드백:」 을 붙여 쓴 글은 언제나 피드백이다.
 */
export function isVerifyOnly(text: string | null | undefined): boolean {
  const t = (text ?? '').trim();
  if (t === '' || t.length > 60 || hasFeedbackPrefix(t)) {
    return false;
  }
  const lower = t.toLowerCase();
  return VERIFY_ONLY.test(lower) && !CHANGE_WORDS.test(lower) && !COMPLAINT_WORDS.test(lower);
}

/** 「진행」·「승인」 또는 「검증만 다시」로 읽히는 글인지 — 병합 대기에서는 어느 쪽도 할 일이 없다(병합은 「병합」, 검증은 GitHub 의 CI). */
export function isApproveOrVerify(text: string | null | undefined): boolean {
  return APPROVE.has(norm(text)) || isVerifyOnly(text);
}

/** 병합 대기의 화면 입력칸에 「진행」·「검증」을 적었을 때의 답 — 「전달했습니다」가 없어 화면이 성공으로 읽지 않는다(화면 계약). */
export const MERGE_WAIT_INPUT_ONLY = '병합 대기에서는 「병합」 버튼 또는 피드백만 받습니다 — 고치게 하려면 내용을 적어 주세요.';

/** 「피드백: …」처럼 피드백이라고 밝혀 쓴 글인지. */
export function hasFeedbackPrefix(text: string | null | undefined): boolean {
  const lower = (text ?? '').trim().toLowerCase();
  return FEEDBACK_PREFIX.some((prefix) => lower.startsWith(prefix));
}

type SessionRefFields = Pick<IssueSession, 'id' | 'projectPath' | 'issueNumber'>;

/**
 * 글 앞의 세션 참조를 떼어 낸다: `#1 진행`, `shop#1 피드백: …`, `acme/shop#1 중단`.
 * 참조가 없거나 대기 세션과 맞지 않으면 null. 같은 번호의 이슈가 두 프로젝트에 대기 중이면 프로젝트까지 써야 한다.
 */
export function splitSessionRef(
  text: string | null | undefined,
  waiting: readonly SessionRefFields[],
): { sessionId: number; rest: string } | null {
  if (text == null) {
    return null;
  }
  const m = /^\s*([A-Za-z0-9_.\-/]*)#(\d+)\s*[:：,]?\s*(.*)$/s.exec(text);
  if (m === null) {
    return null;
  }
  const path = m[1]!.toLowerCase();
  const iid = Number(m[2]);
  const hits = waiting.filter((w) => {
    const project = w.projectPath.toLowerCase();
    return w.issueNumber === iid && (path === '' || project === path || project.endsWith(`/${path}`));
  });
  if (hits.length !== 1) {
    return null;
  }
  return { sessionId: hits[0]!.id, rest: m[3]!.trim() };
}

/** 중단 대상 목록에서 사람이 읽는 상태 말(대기열 NEW·PREPARING·READY 는 따로 구분). */
export function abortStateLabel(state: string | null | undefined): string {
  switch (state ?? '') {
    case NEW:
      return '대기열';
    case PREPARING:
      return '선분석 중';
    case READY:
      return '선분석 완료';
    case ANALYZING:
      return '분석 중';
    case DESIGN_WAIT:
      return '설계 확인 대기';
    case FIXING:
      return '수정 중';
    case VERIFYING:
      return '검증 중';
    case REVIEW_WAIT:
      return '리뷰 확인 대기';
    case PUSHING:
      return '푸시 중';
    case CI_WAIT:
      return 'CI 확인 중';
    case PR_REVIEWING:
      return 'PR 리뷰 중';
    case PR_FIXING:
      return 'PR 수정 중';
    case MERGE_WAIT:
      return '병합 대기';
    case MERGING:
      return '병합 중';
    default:
      return state ?? '';
  }
}

/** 대상 없이 온 중단이 2건 이상에 걸릴 때의 안내: 「중단할 대상을 지정하세요(예: 이슈 중단 shop#1)」 + `ref (상태)` 목록. */
export function abortChooseText(targets: readonly Pick<IssueSession, 'projectPath' | 'issueNumber' | 'state'>[]): string {
  const list = targets.map((t) => `${sessionRef(t)} (${abortStateLabel(t.state)})`).join(', ');
  return `중단할 대상을 지정하세요(예: 이슈 중단 ${sessionRef(targets[0]!)}) — 대상 ${targets.length}건: ${list}`;
}

// 나눈 파일의 이름도 이 파일에서 그대로 가져올 수 있게 다시 내보낸다(3.9.2 에 나눔).
export * from './merge-wait-text.ts';
export * from './pr-reasons.ts';
export * from './review-texts.ts';
export * from './text-util.ts';
export * from './work-texts.ts';
