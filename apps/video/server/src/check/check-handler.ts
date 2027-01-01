import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { ScriptData } from '../api/stage-data.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { AppConfig } from '../config/config.ts';
import { checkRequest } from '../jobs/kinds.ts';
import { buildContext } from '../jobs/prompts.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { StageService } from '../stage/stage-service.ts';
import { createCheckServer } from '../tools/check-tools.ts';
import { checkPrompt } from './check-prompt.ts';
import type { CheckJobInput, CheckService } from './check-service.ts';
import { type CheckItem, scriptItems, visualItems } from './check-text.ts';

export interface CheckHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly episodes: EpisodeService;
  readonly checks: CheckService;
  readonly runClaude: RunClaude;
}

/** 내용 검증 작업: 대본을 쓴 세션과 다른 새 세션이 읽기 도구와 `save_check` 만 갖고 돈다. */
export function registerCheckHandler(queue: JobLanes, deps: CheckHandlerDeps): void {
  queue.handle('CHECK', (job, ctx) => checkJob(deps, job, ctx));
}

async function checkJob(deps: CheckHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const input = job.input as CheckJobInput;
  if (deps.checks.row(input.checkId) === null) {
    return { skipped: true };
  }
  const projectId = Number(job.scope);
  const { what, items } = targetOf(deps, input);
  const episode = 'episodeId' in input ? deps.episodes.get(input.episodeId) : null;
  const { append, prompt } = checkPrompt(
    buildContext(deps, projectId, null, null, episode?.source === 'NOTES' ? episode.groupId : undefined),
    'versionId' in input ? deps.stages.current(projectId, 'PLAN') : null,
    what,
    items,
    episode?.experience ?? null,
    episode?.note ?? null,
  );
  const run = await deps.runClaude(
    checkRequest({
      cwd: deps.projects.dirOf(projectId),
      prompt,
      appendSystemPrompt: append,
      model: deps.config.model,
      effort: deps.config.effort,
      server: createCheckServer({ checkId: input.checkId, items, checks: deps.checks }),
      signal: ctx.signal,
      onActivity: ctx.emit,
      web: episode !== null && episode.note !== null,
    }),
  );
  ctx.noteRun(run);
  const saved = deps.checks.row(input.checkId);
  if (saved === null) {
    return { skipped: true, text: run.text };
  }
  if (saved.status === 'RUNNING') {
    throw new Error('Claude 가 save_check 로 검증 결과를 남기지 않고 끝났습니다.');
  }
  if ('episodeId' in input) {
    deps.episodes.afterCheck(input.episodeId, job.id, input.auto);
  }
  return { findings: saved.findings.length, text: run.text };
}

function targetOf(deps: CheckHandlerDeps, input: CheckJobInput): { readonly what: string; readonly items: CheckItem[] } {
  if ('versionId' in input) {
    const row = deps.stages.version(input.versionId);
    return { what: `대본 v${row.version}`, items: scriptItems(row.data as ScriptData) };
  }
  const row = deps.episodes.get(input.episodeId);
  if (row.visual === null) {
    throw new Error('검증할 대본이 없습니다.');
  }
  return { what: `영상 「${row.title}」의 대본과 화면`, items: visualItems(row.visual) };
}
