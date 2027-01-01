/**
 * 브라우저 저장소(research 와 같은 꼴). 쓸 수 없는 환경(사생활 보호 모드, 막힌 저장소)에서도 예외 없이 동작한다:
 * 읽으면 null, 쓰기는 버린다. 열쇠는 `KEYS` 한 곳에서 정한다(접두어 `va-`).
 */
export const KEYS = {
  /** 밝은·어두운 테마(localStorage). 첫 그리기 전에 `index.html` 의 스크립트가 같은 열쇠로 읽는다. */
  theme: 'va-theme',
  /** 검토 중인 판의 항목 코멘트 초안(sessionStorage, 뒤에 판 id). */
  reviewPrefix: 'va-review:',
  /** 검토 중인 판의 전체 피드백 초안(sessionStorage, 뒤에 판 id). */
  reviewTextPrefix: 'va-review-text:',
  /** 검토 막대의 「앞 판 나란히」를 켰는가(localStorage, `1` 이면 켬). */
  compare: 'va-compare',
  /** 보드에서 고른 분류나 태그(localStorage, `lib/board.ts` 의 열쇠). */
  boardFilter: 'va-board-filter',
  /** 마지막에 보던 프로젝트 화면의 주소(localStorage). 상단 탭 「작업 보드」가 연다(`lib/work-board.ts`). */
  lastWork: 'va-last-work',
  /** 프롬프터의 배속, 글자 크기, 좌우 뒤집기(localStorage, JSON). */
  prompter: 'va-prompter',
  /** 제작 화면 준비 목록의 체크(localStorage, 뒤에 장면 판 id, 장면 번호 JSON 배열). */
  prepPrefix: 'va-prep:',
  /** 플랫폼 관리: 마지막으로 본 대화, 고른 모델, 「재시작 적용」 뒤 창을 다시 열 표시(localStorage). */
  maintainThread: 'va-maintain-thread',
  maintainModel: 'va-maintain-model',
  maintainReopen: 'va-maintain-reopen',
  /** 채팅 패널을 열어 두었는가(sessionStorage, `1` 이면 열림). */
  chatOpen: 'va-chat-open',
  /** 채팅에 쓰다 만 글(sessionStorage, 뒤에 프로젝트 id). */
  chatDraftPrefix: 'va-chat-draft:',
} as const;

/** 저장소 종류: 브라우저에 남는 것(local), 이 탭이 닫힐 때까지(session). */
export type StorageArea = 'local' | 'session';

function store(area: StorageArea): Storage | null {
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readText(key: string, area: StorageArea = 'local'): string | null {
  try {
    return store(area)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** null 이면 지운다. */
export function writeText(key: string, value: string | null, area: StorageArea = 'local'): void {
  try {
    const s = store(area);
    if (value === null) {
      s?.removeItem(key);
    } else {
      s?.setItem(key, value);
    }
  } catch {
    // 저장소가 가득 찼거나 막혀 있다: 이 화면의 메모리 값만 쓴다
  }
}
