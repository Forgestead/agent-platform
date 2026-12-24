import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import type { SearchHit } from '@forgestead/contract/search.ts';

/** `GET /api/search?q=`: 설치된 플랫폼마다 하나, 메뉴와 같은 순서 */
export interface SearchView {
  readonly platforms: readonly PlatformHits[];
}

export interface PlatformHits {
  readonly id: PlatformId;
  /** `off`: 실행 중이 아니다. `old`: 검색에 답하지 않는 옛 버전이다. `error`: 답을 받지 못했다. */
  readonly state: 'ok' | 'off' | 'old' | 'error';
  /** 주소(`href`)는 틀의 것이다(`/dev/agent#s=1`) */
  readonly hits: readonly SearchHit[];
  /** 찾은 것 모두의 수. `hits` 는 앞의 일부다. */
  readonly total: number;
}
