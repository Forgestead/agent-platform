import { rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import type { CheckFinding } from '../api/check.ts';
import { CHARS_PER_SECOND } from '../api/reading.ts';
import { type ReviewFinding, SEEN_KINDS } from '../api/review.ts';
import type { Story } from '../api/story.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { AppConfig } from '../config/config.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { LECTURE_SPECS, lectureRequest } from '../jobs/kinds.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { RenderOptions, RenderResult } from '../render/render-episode.ts';
import { silentSpeech, type SpeechEngine } from '../render/speech.ts';
import { BROWSER_MISSING, FFMPEG_MISSING, findBrowser, findFfmpeg } from '../render/tools-locate.ts';
import type { InspectEpisode } from '../review/review-handler.ts';
import { repairPrompt, reviewText } from '../review/review-prompt.ts';
import type { StageService } from '../stage/stage-service.ts';
import { createLectureServer, type LectureToolContext } from '../tools/lecture-tools.ts';
import { performanceBlock } from '../youtube/performance-prompt.ts';
import type { PerformanceService } from '../youtube/performance-service.ts';
import type { EpisodeJobInput, EpisodeService } from './episode-service.ts';
import { coverOf, episodeDir } from './episode-view.ts';
import type { GroupService, TopicsJobInput } from './group-service.ts';
import { episodePrompt, fixPrompt, type LecturePromptContext, lectureSystemAppend, topicsPrompt } from './lecture-prompt.ts';
import { scriptEpisodePrompt, scriptSystemAppend } from './script-prompt.ts';
import { STORY_GUIDE } from './story-prompt.ts';
import { writeStory } from './story-writer.ts';

/** 렌더링(시험은 가짜를 넘긴다: 브라우저와 ffmpeg 를 띄우지 않게). */
export type RenderEpisode = (options: RenderOptions) => Promise<RenderResult>;

export interface LectureHandlerDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly episodes: EpisodeService;
  readonly groups: GroupService;
  readonly performance: PerformanceService;
  readonly runClaude: RunClaude;
  readonly renderEpisode: RenderEpisode;
  readonly inspectEpisode: InspectEpisode;
  /** 지금 설정의 음성 엔진(화면에서 넣은 키가 먼저, 한 달 글자 수 한도가 걸려 있다). */
  readonly speech: (charsPerSec: number, voice: string | null) => SpeechEngine;
}

/**
 * 강의 영상 작업 처리기. 주제 나누기와 편 작업은 Claude 를 부르고, 렌더는 서버만 돈다.
 * 성공하면 자동 진행 설정에 따라 다음 작업을 넣는다(`afterTopics`, `afterWrite`).
 */
export function registerLectureHandlers(queue: JobLanes, deps: LectureHandlerDeps): void {
  queue.handle('TOPICS', (job, ctx) => topicsJob(deps, job, ctx));
  queue.handle('EPISODE', (job, ctx) => episodeJob(deps, job, ctx));
  queue.handle('RENDER', (job, ctx) => renderJob(deps, job, ctx));
}

/** 그 묶음의 영상이 쓰는 자료만 싣는다(묶음이 많아져도 프롬프트가 길어지지 않게). */
function promptContext(deps: LectureHandlerDeps, projectId: number, groupId: number | null): LecturePromptContext {
  const project = deps.projects.get(projectId);
  return {
    project,
    notes: deps.assets.listFor(projectId, groupId, 'BRIEF').map((row) => ({ row, text: deps.assets.briefText(row) })),
    materials: deps.assets.listFor(projectId, groupId, 'MATERIAL'),
    episodes: deps.episodes.list(projectId),
    groupId,
    charsPerSec: project.speechRate ?? CHARS_PER_SECOND,
  };
}

function scriptAppend(deps: LectureHandlerDeps, projectId: number): string {
  const project = deps.projects.get(projectId);
  const plan = deps.stages.approved(projectId, 'PLAN');
  const script = deps.stages.approved(projectId, 'SCRIPT');
  if (plan === null || script === null) {
    throw new Error('승인한 대본이 없습니다. 대본을 승인한 뒤 다시 만드세요.');
  }
  return scriptSystemAppend({
    project,
    plan,
    script,
    materials: deps.assets.list(projectId, 'MATERIAL'),
    charsPerSec: project.speechRate ?? CHARS_PER_SECOND,
  });
}

/** 저장하기 전의 장면을 소리 없이 찍는다. 목소리의 글자 수를 쓰지 않는다. */
function previewer(deps: LectureHandlerDeps, row: EpisodeRow, charsPerSec: number, signal: AbortSignal): LectureToolContext['preview'] {
  const browserPath = findBrowser(deps.config.browser);
  if (browserPath === null) {
    return null;
  }
  const dir = previewDir(row);
  return async (scene) => {
    const { stills, findings, hints } = await deps.inspectEpisode({
      visual: { title: row.title, scenes: [scene] },
      cover: { title: row.title, series: null, look: deps.projects.get(row.projectId).look },
      speech: silentSpeech(charsPerSec),
      outDir: join(deps.projects.dirOf(row.projectId), dir, scene.id),
      browserPath,
      signal,
      scenes: new Set([scene.id]),
    });
    const at = `${dir}/${scene.id}`.replaceAll('\\', '/');
    return {
      stills: stills.map((s) => ({ beat: s.beat, path: `${at}/${s.file}` })),
      problems: [...findings.filter((f) => SEEN_KINDS.some((k) => k === f.kind)).map(reviewText), ...hints],
    };
  };
}

const previewDir = (row: EpisodeRow) => join(episodeDir(row.number), 'preview');

async function runLecture(
  deps: LectureHandlerDeps,
  job: Job,
  ctx: JobContext,
  kind: 'TOPICS' | 'EPISODE',
  episodeId: number | null,
  prompt: string,
  append: string,
  split?: LectureToolContext['split'],
): Promise<string> {
  const projectId = Number(job.scope);
  const charsPerSec = deps.projects.get(projectId).speechRate ?? CHARS_PER_SECOND;
  const repair = kind === 'EPISODE' ? (job.input as EpisodeJobInput).repair : undefined;
  const preview = episodeId === null ? null : previewer(deps, deps.episodes.get(episodeId), charsPerSec, ctx.signal);
  const server = createLectureServer(
    { episodeId, split, charsPerSec, episodes: deps.episodes, repair, preview },
    LECTURE_SPECS[kind].tools,
  );
  const run = await deps.runClaude(
    lectureRequest(kind, {
      cwd: deps.projects.dirOf(projectId),
      prompt,
      appendSystemPrompt: append,
      model: deps.config.model,
      effort: deps.config.effort,
      server,
      signal: ctx.signal,
      onActivity: ctx.emit,
    }),
  );
  ctx.noteRun(run);
  return run.text;
}

async function topicsJob(deps: LectureHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const projectId = Number(job.scope);
  const input = job.input as Partial<TopicsJobInput>;
  // 묶음이 없던 때(0.47.0 앞)에 줄에 넣은 작업은 그때의 묶음을 쓴다
  const groupId = input.groupId ?? deps.groups.fromLoose(projectId)?.id;
  if (groupId === undefined) {
    throw new Error('나눌 자료가 없습니다. 자료를 먼저 넣으세요.');
  }
  const assetIds = input.assetIds ?? [];
  const added = deps.groups.assetsOf(groupId).filter((a) => assetIds.includes(a.id));
  const before = deps.episodes.list(projectId).map((e) => e.id);
  await deps.performance.refresh();
  const append = [lectureSystemAppend(promptContext(deps, projectId, groupId), false), '', ...performanceBlock(deps.performance.list())];
  const text = await runLecture(deps, job, ctx, 'TOPICS', null, topicsPrompt(added), append.join('\n').trimEnd(), {
    groupId,
    append: assetIds.length > 0,
  });
  const made = deps.episodes
    .list(projectId)
    .map((e) => e.id)
    .filter((id) => !before.includes(id));
  // 새 행(id)이 생겼으면 저장한 것이다(같은 목록이라도 다시 저장하면 행이 바뀐다)
  if (made.length === 0) {
    throw new Error('Claude 가 save_topics 로 영상 목록을 남기지 않고 끝났습니다.');
  }
  deps.episodes.afterTopics(projectId, made, job.id);
  return { episodes: made.length, text };
}

function promptOf(row: EpisodeRow, fix: readonly CheckFinding[], repair: readonly ReviewFinding[], story: Story | null): string {
  if (row.visual !== null && repair.length > 0) {
    return repairPrompt(row, row.visual, episodeDir(row.number).replaceAll('\\', '/'), repair);
  }
  if (row.source === 'SCRIPT') {
    return scriptEpisodePrompt(row);
  }
  return row.visual !== null && fix.length > 0 ? fixPrompt(row, row.visual, fix) : episodePrompt(row, story);
}

/** 노트로 새로 쓰는 편의 이야기. 짜 둔 이야기로 아직 대본을 쓰지 못했으면(앞 작업이 실패했다) 그것을 쓴다. */
async function storyOf(deps: LectureHandlerDeps, row: EpisodeRow, ctx: JobContext): Promise<Story> {
  if (row.story !== null && row.visual === null) {
    return row.story;
  }
  const context = promptContext(deps, row.projectId, row.groupId);
  await deps.performance.refresh();
  return writeStory({
    row,
    ctx,
    runClaude: deps.runClaude,
    charsPerSec: context.charsPerSec,
    append: [lectureSystemAppend(context, false), STORY_GUIDE, performanceBlock(deps.performance.list()).join('\n')].join('\n\n').trimEnd(),
    base: { cwd: deps.projects.dirOf(row.projectId), model: deps.config.model, effort: deps.config.effort },
  });
}

async function episodeJob(deps: LectureHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId, fix = [], repair = [], approved = false } = job.input as EpisodeJobInput;
  const row = deps.episodes.get(episodeId);
  const before = row.visual;
  const script = row.source === 'SCRIPT';
  const append = script ? scriptAppend(deps, row.projectId) : lectureSystemAppend(promptContext(deps, row.projectId, row.groupId), true);
  const story = script || fix.length + repair.length > 0 ? null : await storyOf(deps, row, ctx);
  if (story !== null && before === null) {
    deps.episodes.saveStory(episodeId, story);
  }
  const previews = join(deps.projects.dirOf(row.projectId), previewDir(row));
  let text: string;
  try {
    text = await runLecture(deps, job, ctx, 'EPISODE', episodeId, promptOf(row, fix, repair, story), append);
  } finally {
    await rm(previews, { recursive: true, force: true });
  }
  const saved = deps.episodes.get(episodeId);
  if (saved.visual === null || saved.visual === before || saved.status !== 'WRITTEN') {
    throw new Error('Claude 가 save_episode_visual 로 화면 설계를 남기지 않고 끝났습니다.');
  }
  if (story !== null && before !== null) {
    // 대본을 다 쓰기 전에는 앞 대본의 이야기를 남겨 둔다
    deps.episodes.saveStory(episodeId, story);
  }
  deps.episodes.afterWrite(episodeId, { fix, repair, approved });
  return { episodeId, text };
}

async function renderJob(deps: LectureHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId } = job.input as EpisodeJobInput;
  const row = deps.episodes.get(episodeId);
  if (row.visual === null) {
    throw new Error('화면 설계가 없습니다. 대본을 다시 생성하세요.');
  }
  const browserPath = findBrowser(deps.config.browser);
  const ffmpegPath = findFfmpeg(deps.config.ffmpeg);
  if (browserPath === null) {
    throw new Error(BROWSER_MISSING);
  }
  if (ffmpegPath === null) {
    throw new Error(FFMPEG_MISSING);
  }
  const project = deps.projects.get(row.projectId);
  let lastTenth = -1;
  const result = await deps.renderEpisode({
    visual: row.visual,
    cover: coverOf(row, row.visual, project),
    speech: deps.speech(project.speechRate ?? CHARS_PER_SECOND, project.voice),
    outDir: join(deps.projects.dirOf(row.projectId), episodeDir(row.number)),
    browserPath,
    ffmpegPath,
    signal: ctx.signal,
    onProgress: (step, ratio) => {
      const tenth = Math.floor(ratio * 10);
      if (step === 'frames' && tenth !== lastTenth) {
        lastTenth = tenth;
        ctx.emit('INFO', `프레임 ${tenth * 10}%`);
      }
    },
  });
  if (ctx.signal.aborted) {
    // 다 만든 순간에 멈춘 것: 채팅이 그사이 고친 편에 옛 영상을 붙이지 않는다
    throw new Error('렌더링을 멈췄습니다.');
  }
  const { made, total } = result.segments;
  if (made < total) {
    ctx.emit('INFO', `바뀐 곳만 다시 찍었습니다: ${total}조각 중 ${made}조각(제목 화면 포함)`);
  }
  if (result.overflow.length > 0) {
    ctx.emit('INFO', `글자를 줄여도 자리에 넘친 요소: ${result.overflow.join(', ')}`);
  }
  deps.episodes.rendered(episodeId, result.seconds, result.chapters);
  return { episodeId, seconds: result.seconds, frames: result.frames, captured: result.captured };
}
