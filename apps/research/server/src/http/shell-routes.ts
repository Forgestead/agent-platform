import { MANIFEST_PATH, STATUS_PATH } from '@forgestead/contract/manifest.ts';
import type { Status } from '@forgestead/contract/status.ts';
import type { Hono } from 'hono';

import { manifest } from '../shell/manifest.ts';

/** 통합 틀이 읽는 두 주소: 소개서와 상태. 약속은 `packages/contract` 에 있다. */
export function shellRoutes(version: string, status: () => Status): (app: Hono) => void {
  return (app) => {
    app.get(MANIFEST_PATH, (c) => c.json(manifest(version)));
    app.get(STATUS_PATH, (c) => c.json(status()));
  };
}
