import { join } from 'node:path';

import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { CHARS_PER_SECOND } from '../api/reading.ts';
import type { AppConfig } from '../config/config.ts';
import { reviewRequest } from '../jobs/kinds.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { coverOf, episodeDir } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { Inspection, InspectOptions } from '../render/inspect.ts';
import type { SpeechEngine } from '../render/speech.ts';
import { BROWSER_MISSING, findBrowser } from '../render/tools-locate.ts';
import { createReviewServer } from '../tools/review-tools.ts';
import { reviewPrompt } from './review-prompt.ts';
import { type ReviewJobInput, type ReviewService, sceneKey } from './review-service.ts';

/** 정지 화면 찍기와 재기(시험은 가짜를 넘긴다: 브라우저를 띄우지 않게). */
export type InspectEpisode = (options: InspectOptions) => Promise<Inspection>;

export interface ReviewHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly reviews: ReviewService;
  readonly runClaude: RunClaude;
  readonly inspectEpisode: InspectEpisode;
  readonly speech: (charsPerSec: number, voice: string | null) => SpeechEngine;
}

/** 영상 검증 작업: 앞에서 지적이 없던 장면은 빼고 정지 화면을 찍어, 화면을 짠 세션과 다른 새 세션이 본다. */
export function registerReviewHandler(queue: JobLanes, deps: ReviewHandlerDeps): void {
  queue.handle('REVIEW', (job, ctx) => reviewJob(deps, job, ctx));
}

async function reviewJob(deps: ReviewHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId, reviewId, mode } = job.input as ReviewJobInput;
  const review = deps.reviews.running(reviewId);
  if (review === null) {
    return { skipped: true };
  }
  const row = deps.episodes.get(episodeId);
  const { visual } = row;
  if (visual === null) {
    throw new Error('검증할 화면이 없습니다.');
  }
  const browserPath = findBrowser(deps.config.browser);
  if (browserPath === null) {
    throw new Error(BROWSER_MISSING);
  }
  const project = deps.projects.get(row.projectId);
  const cwd = deps.projects.dirOf(row.projectId);
  const dir = episodeDir(row.number);
  const scenes = new Set(visual.scenes.filter((s) => !review.clean.includes(sceneKey(s))).map((s) => s.id));
  ctx.emit('INFO', `정지 화면을 찍습니다: ${visual.scenes.length}장면 중 ${scenes.size}장면`);
  const inspection = await deps.inspectEpisode({
    visual,
    cover: coverOf(row, visual, project),
    speech: deps.speech(project.speechRate ?? CHARS_PER_SECOND, project.voice),
    outDir: join(cwd, dir),
    browserPath,
    signal: ctx.signal,
    scenes,
  });
  let text = '';
  if (inspection.stills.length === 0) {
    const { findings } = inspection;
    if (deps.reviews.running(reviewId) !== null) {
      deps.reviews.save(reviewId, visual, { summary: '앞에서 확인한 화면 그대로라 소리만 쟀습니다.', findings, opinions: [] });
    }
  } else {
    // 윈도우에서도 Read 에 줄 경로는 `/` 로 적는다
    const { append, prompt } = reviewPrompt(row, visual, dir.replaceAll('\\', '/'), inspection);
    const run = await deps.runClaude(
      reviewRequest({
        cwd,
        prompt,
        appendSystemPrompt: append,
        model: deps.config.model,
        effort: deps.config.effort,
        server: createReviewServer({ inspection, save: (result) => deps.reviews.save(reviewId, visual, result) }),
        signal: ctx.signal,
        onActivity: ctx.emit,
      }),
    );
    ctx.noteRun(run);
    text = run.text;
  }
  const saved = deps.reviews.ofEpisode(episodeId);
  if (saved?.id !== reviewId) {
    return { skipped: true, text };
  }
  if (saved.status === 'RUNNING') {
    throw new Error('Claude 가 save_review 로 검증 결과를 남기지 않고 끝났습니다.');
  }
  deps.episodes.afterReview(episodeId, job.id, mode);
  return { findings: saved.findings.length, text };
}
