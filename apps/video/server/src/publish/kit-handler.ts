import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { PublishKit } from '../api/publish-kit.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { AppConfig } from '../config/config.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { kitRequest } from '../jobs/kinds.ts';
import { BRIEFS_MAX_CHARS } from '../jobs/prompts.ts';
import type { EpisodeJobInput, EpisodeService } from '../lecture/episode-service.ts';
import { episodeDir, THUMBS } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { RenderThumbnails } from '../render/thumbnail.ts';
import { stageMarkdown } from '../stage/markdown.ts';
import type { StageService } from '../stage/stage-service.ts';
import { createKitServer, type KitDraft } from '../tools/kit-tools.ts';
import { performanceBlock } from '../youtube/performance-prompt.ts';
import type { PerformanceService } from '../youtube/performance-service.ts';
import { drawThumbnails } from './kit-actions.ts';
import { kitPrompt, kitSystemAppend } from './kit-prompt.ts';

export interface KitHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: Pick<StageService, 'approved'>;
  readonly episodes: EpisodeService;
  readonly performance: PerformanceService;
  readonly runClaude: RunClaude;
  readonly renderThumbnails: RenderThumbnails;
}

export function registerKitHandler(queue: JobLanes, deps: KitHandlerDeps): void {
  queue.handle('PUBLISH', (job, ctx) => kitJob(deps, job, ctx));
}

/** 후보를 만들고 썸네일을 그린다. 일부만 다시 만들면 나머지와 사람이 고친 것은 그대로다. */
async function kitJob(deps: KitHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId, part = 'all' } = job.input as EpisodeJobInput;
  const row = deps.episodes.get(episodeId);
  const visual = row.ownFile === null ? (row.visual ?? null) : null;
  await deps.performance.refresh();
  let draft: KitDraft | null = null;
  const run = await deps.runClaude(
    kitRequest({
      cwd: deps.projects.dirOf(row.projectId),
      prompt: kitPrompt(row, part),
      appendSystemPrompt: kitSystemAppend({
        project: deps.projects.get(row.projectId),
        row,
        source: visual === null ? sourceText(deps, row) : '',
        performance: performanceBlock(deps.performance.list()),
      }),
      model: deps.config.model,
      effort: deps.config.effort,
      server: createKitServer({ part, visual, save: (d) => (draft = d) }),
      signal: ctx.signal,
      onActivity: ctx.emit,
    }),
  );
  ctx.noteRun(run);
  const made = draft as KitDraft | null;
  if (made === null) {
    throw new Error('Claude가 후보를 남기지 않고 끝났습니다. 다시 만드세요.');
  }
  const old = row.kit;
  let thumbnails = old?.thumbnails ?? [];
  if (made.thumbnails !== null && visual !== null) {
    ctx.emit('INFO', '썸네일을 그립니다.');
    const files = await drawThumbnails(deps, row, visual, made.thumbnails);
    thumbnails = made.thumbnails.map((t, i) => ({ ...t, file: files[i]! }));
  }
  if (ctx.signal.aborted) {
    throw new Error('멈췄습니다.');
  }
  const kit: PublishKit = {
    thumbnails,
    titles: made.titles ?? old?.titles ?? [],
    description: made.description ?? old?.description ?? row.goal,
    tags: made.tags ?? old?.tags ?? [],
    // 새로 만든 것은 첫 후보를 고른 것으로 둔다
    thumbnail: made.thumbnails === null ? (old?.thumbnail ?? null) : 0,
    title: made.titles === null ? (old?.title ?? 0) : 0,
  };
  deps.episodes.prepared(episodeId, kit);
  await pruneThumbs(join(deps.projects.dirOf(row.projectId), episodeDir(row.number), THUMBS), kit);
  return { episodeId, part };
}

/** 이제 쓰지 않는 썸네일 그림을 지운다. */
async function pruneThumbs(dir: string, kit: PublishKit): Promise<void> {
  const used = new Set(kit.thumbnails.map((t) => t.file));
  for (const name of await readdir(dir).catch(() => [])) {
    if (!used.has(name)) {
      await rm(join(dir, name), { force: true });
    }
  }
}

/** 완성 파일을 넣은 영상의 바탕 글: 승인한 대본, 없으면 그 영상의 노트. */
function sourceText(deps: KitHandlerDeps, row: EpisodeRow): string {
  const script = row.source === 'SCRIPT' ? deps.stages.approved(row.projectId, 'SCRIPT') : null;
  const text =
    script === null
      ? deps.assets
          .listFor(row.projectId, row.groupId, 'BRIEF')
          .map((a) => `## ${a.file}\n\n${deps.assets.briefText(a)}`)
          .join('\n\n')
      : stageMarkdown('SCRIPT', script.version, script.data, new Map());
  return text.slice(0, BRIEFS_MAX_CHARS);
}
