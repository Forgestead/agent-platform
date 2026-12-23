import type { Hono } from 'hono';

import type { AppConfig } from '../config/config.ts';
import { type StatusSources, systemStatus } from '../system/status.ts';

/** 상태 API. 재시작과 종료(core `http/system-control.ts`)와 달리 `main` 의 정리 함수가 필요 없어 `createHandler` 가 늘 붙인다. */
export function statusRoute(app: Hono, config: AppConfig, sources: StatusSources): void {
  app.get('/api/system/status', (c) => c.json(systemStatus(config, sources)));
}
