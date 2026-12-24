/**
 * 검색: 플랫폼이 자기 기록에서 찾은 것. 틀은 검색어를 플랫폼마다 보내고 받은 것을 그대로 나눠 보인다.
 * 무엇을 뒤질지와 어느 화면으로 보낼지는 플랫폼이 정하고, 맞추고 줄 세우고 자르는 규칙은 build-search.ts 한 곳에 둔다.
 */
/** `GET ?q=<검색어>` 로 {@link SearchResult} 를 준다. 이 주소가 있는 플랫폼은 소개서의 `search` 를 적는다. */
export const SEARCH_PATH = '/api/shell/search';

/** 이보다 짧은 검색어로는 찾지 않는다(거의 모든 기록이 걸린다). */
export const QUERY_MIN = 2;
export const QUERY_MAX = 100;
/** 플랫폼 하나가 주는 결과의 상한 */
export const HITS_MAX = 30;
export const SNIPPET_MAX = 160;

export interface SearchHit {
  /** 플랫폼 안에서 겹치지 않는다 */
  readonly id: string;
  /** 무엇인지(`이슈`, `문헌`). 화면에 그대로 보인다. */
  readonly kind: string;
  readonly title: string;
  /** 어디의 것인지(프로젝트, 저장소 이름). 없으면 null. */
  readonly place: string | null;
  /** 본문에서 검색어가 나온 자리. 제목에만 있으면 null. */
  readonly snippet: string | null;
  /** 누르면 여는 화면(플랫폼 안의 경로, `/` 로 시작) */
  readonly href: string;
  /** ISO 8601 */
  readonly at: string;
}

export interface SearchResult {
  readonly contract: number;
  /** 제목에서 찾은 것이 먼저, 그 안에서는 새것부터. {@link HITS_MAX}개까지. */
  readonly hits: readonly SearchHit[];
  /** 찾은 것 모두의 수 */
  readonly total: number;
}

/** 견주는 글: 맥에서 온 풀어 쓴 한글을 모으고 대소문자를 없앤다. */
export const fold = (text: string): string => text.normalize('NFC').toLowerCase();

/** 빈칸으로 나눈 검색어. 모두 들어 있어야 찾은 것이다. 너무 짧으면 빈 목록 */
export function searchTerms(query: string): string[] {
  const q = fold(query).trim().slice(0, QUERY_MAX);
  return q.length < QUERY_MIN ? [] : [...new Set(q.split(/\s+/))];
}
