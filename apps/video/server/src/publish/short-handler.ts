import { join } from 'node:path';

import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { CHARS_PER_SECOND } from '../api/reading.ts';
import type { ShortVideo } from '../api/short.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { shortRequest } from '../jobs/kinds.ts';
import type { ShortJobInput } from '../lecture/episode-shorts.ts';
import { episodeDir, SHORT_DIR } from '../lecture/episode-view.ts';
import type { LectureHandlerDeps } from '../lecture/lecture-handlers.ts';
import { silentSpeech } from '../render/speech.ts';
import { BROWSER_MISSING, FFMPEG_MISSING, findBrowser, findFfmpeg } from '../render/tools-locate.ts';
import { createShortServer, type ShortDraft } from '../tools/short-tools.ts';
import { shortPrompt, shortSystemAppend } from './short-prompt.ts';

export type ShortHandlerDeps = Pick<
  LectureHandlerDeps,
  'config' | 'projects' | 'episodes' | 'runClaude' | 'renderEpisode' | 'inspectEpisode' | 'speech'
>;

export function registerShortHandler(queue: JobLanes, deps: ShortHandlerDeps): void {
  queue.handle('SHORT', (job, ctx) => shortJob(deps, job, ctx));
}

/** 쇼츠의 말과 샷을 정하고(Claude) 세로로 찍는다. 사람이 말만 고쳤으면 찍기만 한다. */
async function shortJob(deps: ShortHandlerDeps, job: Job, ctx: JobContext): Promise<unknown> {
  const { episodeId, says } = job.input as ShortJobInput;
  // 줄이 비어 있으면 접수하는 자리에서 바로 불린다. 편에 작업 번호를 적은 뒤에 읽는다(`makeShort`)
  await Promise.resolve();
  const row = deps.episodes.get(episodeId);
  if (!deps.episodes.makingShort(episodeId, job.id) || row.visual === null) {
    throw new Error('그사이 본편이 바뀌었습니다. 쇼츠를 다시 만드세요.');
  }
  const browserPath = findBrowser(deps.config.browser);
  const ffmpegPath = findFfmpeg(deps.config.ffmpeg);
  if (browserPath === null || ffmpegPath === null) {
    throw new Error(browserPath === null ? BROWSER_MISSING : FFMPEG_MISSING);
  }
  const project = deps.projects.get(row.projectId);
  const charsPerSec = project.speechRate ?? CHARS_PER_SECOND;
  const outDir = join(deps.projects.dirOf(row.projectId), episodeDir(row.number), SHORT_DIR);
  const cover = { title: row.visual.title, series: null, part: null, look: project.look, music: project.music, tall: true };
  /** 박자마다의 정지 화면(차례대로). 다시 찍기 전의 것을 덮는다. */
  let stills: readonly (string | null)[] = [];
  let looked: EpisodeVisual | null = null;
  const look = async (visual: EpisodeVisual): Promise<string[]> => {
    const seen = await deps.inspectEpisode({
      visual,
      cover,
      speech: silentSpeech(charsPerSec),
      outDir,
      browserPath,
      signal: ctx.signal,
      scenes: new Set(visual.scenes.map((s) => s.id)),
    });
    looked = visual;
    stills = visual.scenes.flatMap((s) =>
      s.beats.map((_, k) => seen.stills.find((x) => x.scene === s.id && x.beat === k + 1)?.file ?? null),
    );
    return seen.findings.filter((f) => f.kind === 'OVERLAP').map((f) => `${f.scene} 박자 ${f.beat}: ${f.reason} ${f.suggestion}`);
  };

  const draft = says === undefined ? await write(deps, row, row.visual, charsPerSec, look, ctx) : reworded(row, says);
  if (looked !== draft.visual) {
    await look(draft.visual);
  }
  ctx.emit('INFO', '쇼츠를 세로 영상으로 만듭니다.');
  const made = await deps.renderEpisode({
    visual: draft.visual,
    cover,
    speech: deps.speech(charsPerSec, project.voice),
    outDir,
    browserPath,
    ffmpegPath,
    signal: ctx.signal,
  });
  if (ctx.signal.aborted) {
    throw new Error('멈췄습니다.');
  }
  const starts = made.timeline.scenes.flatMap((s) => s.beats.map((b) => b.start));
  const video: ShortVideo = {
    visual: draft.visual,
    seconds: made.seconds,
    beats: draft.visual.scenes
      .flatMap((s) => s.beats)
      .map((b, i) => ({ at: starts[i] ?? 0, say: b.say, note: draft.notes[i] ?? '', still: stills[i] ?? null })),
    titles: draft.titles,
    // 말만 고치는 동안 사람이 제목을 바꿨을 수 있다
    title: says === undefined ? 0 : (deps.episodes.get(episodeId).short?.video?.title ?? 0),
  };
  deps.episodes.shortMade(episodeId, job.id, video);
  return { episodeId, seconds: made.seconds };
}

async function write(
  deps: ShortHandlerDeps,
  row: EpisodeRow,
  visual: EpisodeVisual,
  charsPerSec: number,
  look: (visual: EpisodeVisual) => Promise<readonly string[]>,
  ctx: JobContext,
): Promise<ShortDraft> {
  let draft: ShortDraft | null = null;
  const run = await deps.runClaude(
    shortRequest({
      cwd: deps.projects.dirOf(row.projectId),
      prompt: shortPrompt(row),
      appendSystemPrompt: shortSystemAppend(row, visual),
      model: deps.config.model,
      effort: deps.config.effort,
      server: createShortServer({ visual, charsPerSec, look, save: (d) => (draft = d) }),
      signal: ctx.signal,
      onActivity: ctx.emit,
    }),
  );
  ctx.noteRun(run);
  const made = draft as ShortDraft | null;
  if (made === null) {
    throw new Error('Claude가 쇼츠를 남기지 않고 끝났습니다. 다시 만드세요.');
  }
  return made;
}

/** 지금 쇼츠의 말만 바꾼 것. */
function reworded(row: EpisodeRow, says: readonly string[]): ShortDraft {
  const old = row.short?.video ?? null;
  if (old === null) {
    throw new Error('고칠 쇼츠가 없습니다. 쇼츠를 다시 만드세요.');
  }
  let i = 0;
  const scenes = old.visual.scenes.map((s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, say: says[i++] ?? b.say })) }));
  return { visual: { ...old.visual, scenes }, notes: old.beats.map((b) => b.note), titles: old.titles };
}
