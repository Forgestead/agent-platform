import type { JobQueue } from '@forgestead/agent-core/jobs/queue.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import type { AssetService } from '../asset/asset-service.ts';
import type { RunClaude } from '../boot/services.ts';
import type { AppConfig } from '../config/config.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { StageService } from '../stage/stage-service.ts';

export interface HandlerDeps {
  readonly config: AppConfig;
  readonly jobs: JobStore;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly runClaude: RunClaude;
}

/** 작업 줄 처리기 등록(작업 8 에서 채운다). */
export function registerHandlers(_queue: JobQueue, _deps: HandlerDeps): void {}
