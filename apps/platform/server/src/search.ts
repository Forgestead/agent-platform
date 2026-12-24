import { log } from '@forgestead/agent-core/log.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { compatibility } from '@forgestead/contract/manifest.ts';
import { parseSearch } from '@forgestead/contract/parse.ts';
import { SEARCH_PATH, searchTerms } from '@forgestead/contract/search.ts';

import type { PlatformView } from './api/platforms.ts';
import type { PlatformHits, SearchView } from './api/search.ts';
import { type Manifests, type ReadJson, readJson, valid } from './platforms/manifests.ts';

/** 검색어를 켜진 플랫폼에 함께 보내고 받은 것을 모은다. 하나가 답하지 않아도 나머지는 보인다. */
export class Search {
  readonly #list: () => readonly PlatformView[];
  readonly #manifests: Manifests;
  readonly #read: ReadJson;

  constructor(list: () => readonly PlatformView[], manifests: Manifests, read: ReadJson = readJson) {
    this.#list = list;
    this.#manifests = manifests;
    this.#read = read;
  }

  async find(query: string): Promise<SearchView> {
    if (searchTerms(query).length === 0) {
      return { platforms: [] };
    }
    const installed = this.#list().filter((p) => p.state !== 'missing');
    return { platforms: await Promise.all(installed.map((p) => this.#one(p, query))) };
  }

  async #one(p: PlatformView, query: string): Promise<PlatformHits> {
    const none = { id: p.id, hits: [], total: 0 };
    if (p.state !== 'running' || p.port === null) {
      return { ...none, state: 'off' };
    }
    try {
      const manifest = await this.#manifests.of(p.id, p.port, p.version);
      if (manifest.search === undefined || compatibility(manifest.contract) !== 'ok') {
        return { ...none, state: 'old' };
      }
      const found = valid(parseSearch(await this.#read(p.port, `${SEARCH_PATH}?q=${encodeURIComponent(query)}`)));
      return { id: p.id, state: 'ok', hits: found.hits.map((h) => ({ ...h, href: appUrl(h.href, `/${p.id}`) })), total: found.total };
    } catch (e) {
      // 검색어는 로그에 남기지 않는다
      log.warn(`${p.name}에서 검색하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return { ...none, state: 'error' };
    }
  }
}
