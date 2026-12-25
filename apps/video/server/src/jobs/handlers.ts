import { resumeOrRestart } from '@forgestead/agent-core/claude/resume.ts';
import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { ClaudeRunResult } from '@forgestead/agent-core/claude/types.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';

import { CHARS_PER_SECOND } from '../api/reading.ts';
import { type JobKind, type ProjectSettings, STAGE_LABELS, type StageName } from '../api/stage-data.ts';
import { type AssetService, NO_NOTES_MESSAGE } from '../asset/asset-service.ts';
import type { AppConfig } from '../config/config.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { StageJobInput, StageService } from '../stage/stage-service.ts';
import { createVideoServer } from '../tools/video-tools.ts';
import { performanceBlock } from '../youtube/performance-prompt.ts';
import type { PerformanceService } from '../youtube/performance-service.ts';
import { buildRequest, type JobSpec, specFor, stageSessionOf } from './kinds.ts';
import { buildContext, jobPrompt, type PromptContext, type PromptJob, systemAppend } from './prompts.ts';

export interface HandlerDeps {
  readonly config: AppConfig;
  readonly jobs: JobStore;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly performance: PerformanceService;
  readonly runClaude: RunClaude;
}

/**
 * 작업 줄 처리기(core `JobQueue.handle`). 작업마다 맞춤 도구 서버를 새로 만들고, 표(`kinds.ts`)대로 실행기에 요청한다.
 * 성공한 실행만 `ctx.noteRun` 으로 남긴다(실패한 실행의 토큰은 core 큐가 남긴다).
 */
export function registerHandlers(queue: JobLanes, deps: HandlerDeps): void {
  queue.handle('MATERIAL', (job, ctx) => materialJob(deps, job, ctx));
  for (const kind of ['PLAN', 'SCRIPT', 'SCENES', 'REVISE'] as const) {
    queue.handle(kind, (job, ctx) => stageJob(deps, job, ctx));
  }
}

async function materialJob(deps: HandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const assetId = (job.input as { assetId: number }).assetId;
  const row = deps.assets.get(assetId);
  deps.assets.markAnalyzing(row.id, job.id);
  const spec = specFor('MATERIAL', null);
  const context = buildContext(deps, row.projectId, null, null);
  const run = await runOnce(deps, job, ctx, spec, {
    stage: null,
    assetId: row.id,
    settings: settingsOf(context),
    prompt: jobPrompt(context, { kind: 'MATERIAL', asset: row }),
    append: systemAppend(context),
    resume: null,
  });
  ctx.noteRun(run);
  if (deps.assets.get(assetId).analysis === null) {
    throw new Error(NO_NOTES_MESSAGE);
  }
  return { assetId, text: run.text };
}

async function stageJob(deps: HandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const projectId = Number(job.scope);
  const input = job.input as StageJobInput;
  const stage: StageName = job.kind === 'REVISE' ? input.stage : (job.kind as StageName);
  const reviseId = job.kind === 'REVISE' ? (input.versionId ?? null) : null;
  const spec = specFor(job.kind as JobKind, stage);
  // 기획은 지난 영상의 성과를 근거로 쓴다
  if (stage === 'PLAN') {
    await deps.performance.refresh();
  }
  const context = buildContext(deps, projectId, stage, reviseId);
  const promptJob: PromptJob =
    job.kind === 'REVISE'
      ? { kind: 'REVISE', stage, version: context.revise?.version ?? 0 }
      : { kind: job.kind as 'PLAN' | 'SCRIPT' | 'SCENES' };
  // 이 작업에서 물은(돌려받은 열린) 질문. 세션이 없어 한 번 더 돌아도 함께 센다
  const asked = new Set<number>();
  // 프롬프트와 저장 검사는 같은 설정(작업을 시작할 때의 분류와 목표 길이)을 쓴다
  const parts = {
    stage,
    assetId: null,
    asked,
    settings: settingsOf(context),
    prompt: jobPrompt(context, promptJob),
    append: [systemAppend(context), ...(stage === 'PLAN' ? ['', ...performanceBlock(deps.performance.list())] : [])].join('\n').trimEnd(),
  };
  const resume = stageSessionOf(deps.jobs, projectId, job.id);
  // 이어 쓸 세션이 지워졌으면(Claude Code 의 세션 파일 정리 등) 새 세션으로 한 번 더 돈다
  const run = await resumeOrRestart(resume, (session) => runOnce(deps, job, ctx, spec, { ...parts, resume: session }), {
    signal: ctx.signal,
    onRestart: () => ctx.emit('INFO', '이어 쓸 단계 세션이 없어 새 세션으로 시작합니다.'),
  });
  ctx.noteRun(run);
  const saved = deps.stages.versionOfJob(job.id);
  if (saved !== null) {
    deps.stages.afterStageJob(saved);
    return { saved: true, versionId: saved.id, version: saved.version, text: run.text };
  }
  if (asked.size > 0) {
    // 질문만 남기고 끝났다(앞 작업이 남긴 열린 질문을 다시 물은 것도 친다) — 사람이 답한 뒤 다시 시작한다
    return { saved: false, questions: asked.size, text: run.text };
  }
  throw new Error(`Claude 가 ${spec.tools[0]} 로 ${STAGE_LABELS[stage]}을 남기지 않고 끝났습니다.`);
}

function settingsOf(context: PromptContext): ProjectSettings {
  return { category: context.project.category, targetSec: context.project.targetSec };
}

interface RunParts {
  readonly stage: StageName | null;
  readonly assetId: number | null;
  readonly settings: ProjectSettings;
  readonly asked?: Set<number>;
  readonly prompt: string;
  readonly append: string;
  readonly resume: string | null;
}

/** 실행 한 번. 맞춤 도구 서버는 실행마다 새로 만든다(core 규칙). */
function runOnce(deps: HandlerDeps, job: Job, ctx: JobContext, spec: JobSpec, parts: RunParts): Promise<ClaudeRunResult> {
  const projectId = Number(job.scope);
  const server = createVideoServer(
    {
      projectId,
      jobId: job.id,
      stage: parts.stage,
      assetId: parts.assetId,
      settings: parts.settings,
      charsPerSec: deps.projects.get(projectId).speechRate ?? CHARS_PER_SECOND,
      assets: deps.assets,
      stages: deps.stages,
      asked: parts.asked,
    },
    spec.tools,
  );
  return deps.runClaude(
    buildRequest(spec, {
      cwd: deps.projects.dirOf(projectId),
      prompt: parts.prompt,
      appendSystemPrompt: parts.append,
      resumeSessionId: parts.resume,
      model: deps.config.model,
      effort: deps.config.effort,
      server,
      signal: ctx.signal,
      onActivity: ctx.emit,
    }),
  );
}
