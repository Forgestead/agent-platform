/**
 * 하네스 목록: 에이전트가 고를 수 있는 스킬과 MCP. 통합 화면의 「하네스」가 생기기 전까지는 가진 플랫폼이 준다.
 * 이름과 설명만 준다. 본문, 명령, 주소는 비밀이 섞일 수 있고 고르는 데 필요하지 않다.
 */
/** `GET` 으로 {@link HarnessCatalog} 를 준다. 이 주소가 있는 플랫폼은 소개서의 `harness` 를 true 로 적는다. */
export const HARNESS_PATH = '/api/shell/harness';

export const HARNESS_MAX = 200;
export const HARNESS_TEXT_MAX = 500;

export interface HarnessItem {
  /** 바뀌지 않는 이름(`regression-test`). 에이전트는 이것만 저장한다. 영문 소문자, 숫자, `-`, `_`. */
  readonly id: string;
  /** 언제 쓰는지 한 줄. 없으면 null. */
  readonly description: string | null;
  /** 꺼 두었으면 false. 골라 둘 수는 있지만 작업에 실리지 않는다. */
  readonly enabled: boolean;
}

export interface HarnessCatalog {
  readonly contract: number;
  readonly skills: readonly HarnessItem[];
  readonly mcp: readonly HarnessItem[];
}
