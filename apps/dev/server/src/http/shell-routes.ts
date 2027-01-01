import { HARNESS_PATH, type HarnessCatalog } from '@forgestead/contract/harness.ts';
import { MANIFEST_PATH, STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { SEARCH_PATH, type SearchResult } from '@forgestead/contract/search.ts';
import type { Status } from '@forgestead/contract/status.ts';
import type { Hono } from 'hono';

import { manifest } from '../shell/manifest.ts';

/** 통합 틀이 읽는 주소: 소개서, 상태, 검색, 스킬과 MCP 의 목록. 약속은 `packages/contract` 에 있다. */
export function shellRoutes(
  version: string,
  status: () => Status,
  search: (query: string) => SearchResult,
  harness: () => HarnessCatalog,
): (app: Hono) => void {
  return (app) => {
    app.get(MANIFEST_PATH, (c) => c.json(manifest(version)));
    app.get(STATUS_PATH, (c) => c.json(status()));
    app.get(SEARCH_PATH, (c) => c.json(search(c.req.query('q') ?? '')));
    app.get(HARNESS_PATH, (c) => c.json(harness()));
  };
}
