import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { AppConfig } from '../config/config.ts';
import { ideaRequest } from '../jobs/kinds.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import { createIdeaServer } from '../tools/idea-tools.ts';
import { performanceBlock } from '../youtube/performance-prompt.ts';
import type { PerformanceService } from '../youtube/performance-service.ts';
import { ideaPrompt } from './idea-prompt.ts';
import type { IdeaJobInput, TopicService } from './topic-service.ts';

export interface IdeaHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly topics: TopicService;
  readonly performance: PerformanceService;
  readonly runClaude: RunClaude;
}

/** 주제 후보 찾기: 지난 영상의 성과와 웹에서 찾은 것을 근거로 다음 주제를 후보에 쌓는다. 고르는 것은 사람이다. */
export function registerIdeaHandler(queue: JobLanes, deps: IdeaHandlerDeps): void {
  queue.handle('IDEAS', (job, ctx) => ideasJob(deps, job, ctx));
}

async function ideasJob(deps: IdeaHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { hint } = job.input as IdeaJobInput;
  await deps.performance.refresh();
  // 프로젝트에 속하지 않는 작업이라 빈 폴더에서 돈다(읽기 도구도 주지 않는다)
  const cwd = join(deps.config.home, 'ideas');
  mkdirSync(cwd, { recursive: true });
  const waiting = deps.topics.list().map((t) => t.title);
  const made = deps.projects.list().map((p) => ({ name: p.name, episodes: deps.episodes.list(p.id).map((e) => e.title) }));
  const { append, prompt } = ideaPrompt({ hint, waiting, made, performance: performanceBlock(deps.performance.list()) });
  let count = 0;
  const run = await deps.runClaude(
    ideaRequest({
      cwd,
      prompt,
      appendSystemPrompt: append,
      model: deps.config.model,
      effort: deps.config.effort,
      server: createIdeaServer({
        topics: deps.topics,
        known: [...waiting, ...made.flatMap((m) => [m.name, ...m.episodes])],
        onSaved: (n) => (count = n),
      }),
      signal: ctx.signal,
      onActivity: ctx.emit,
    }),
  );
  ctx.noteRun(run);
  if (count === 0) {
    throw new Error('Claude 가 save_ideas 로 주제 후보를 남기지 않고 끝났습니다.');
  }
  return { ideas: count, text: run.text };
}
