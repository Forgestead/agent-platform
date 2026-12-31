import { join } from 'node:path';

import type { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { CHARS_PER_SECOND } from '../api/reading.ts';
import { fixable, REVIEW_FIXES_MAX, type ReviewFinding, SEEN_KINDS } from '../api/review.ts';
import type { ShortVideo } from '../api/short.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { reviewRequest, shortRequest } from '../jobs/kinds.ts';
import type { ShortJobInput } from '../lecture/episode-shorts.ts';
import { episodeDir, SHORT_DIR } from '../lecture/episode-view.ts';
import type { LectureHandlerDeps } from '../lecture/lecture-handlers.ts';
import type { Inspection } from '../render/inspect.ts';
import { silentSpeech } from '../render/speech.ts';
import { BROWSER_MISSING, FFMPEG_MISSING, findBrowser, findFfmpeg } from '../render/tools-locate.ts';
import { reviewPrompt, reviewText } from '../review/review-prompt.ts';
import { createReviewServer } from '../tools/review-tools.ts';
import { createShortServer, type ShortDraft } from '../tools/short-tools.ts';
import { SHORT_REVIEW_NOTE, shortPrompt, shortRepairPrompt, shortSystemAppend } from './short-prompt.ts';

export type ShortHandlerDeps = Pick<
  LectureHandlerDeps,
  'config' | 'projects' | 'episodes' | 'runClaude' | 'renderEpisode' | 'inspectEpisode' | 'speech'
>;

export function registerShortHandler(queue: JobLanes, deps: ShortHandlerDeps): void {
  queue.handle('SHORT', (job, ctx) => shortJob(deps, job, ctx));
}

/** 쇼츠의 말과 샷을 정하고(Claude), 다른 세션이 정지 화면을 보고, 세로로 찍는다. 사람이 말만 고쳤으면 찍기만 한다. */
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
  /** 마지막으로 찍은 것. 정지 화면은 다시 찍을 때마다 덮는다. */
  let looked: { readonly visual: EpisodeVisual; readonly seen: Inspection } | null = null;
  const look = async (visual: EpisodeVisual): Promise<Inspection> => {
    if (looked?.visual === visual) {
      return looked.seen;
    }
    const all = await deps.inspectEpisode({
      visual,
      cover,
      speech: silentSpeech(charsPerSec),
      outDir,
      browserPath,
      signal: ctx.signal,
      scenes: new Set(visual.scenes.map((s) => s.id)),
    });
    // 목소리 없이 찍은 것이라 소리의 지적은 뜻이 없다
    const seen = { ...all, findings: all.findings.filter((f) => SEEN_KINDS.some((k) => k === f.kind)) };
    looked = { visual, seen };
    return seen;
  };

  const writing: Writing = { deps, row, main: row.visual, charsPerSec, look, ctx };
  const { draft, issues } =
    says === undefined ? await writeChecked(writing, project.checkVideo) : { draft: reworded(row, says), issues: [] as string[] };
  const { stills } = await look(draft.visual);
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
      .flatMap((s) =>
        s.beats.map((b, k) => ({ say: b.say, still: stills.find((x) => x.scene === s.id && x.beat === k + 1)?.file ?? null })),
      )
      .map((b, i) => ({ ...b, at: starts[i] ?? 0, note: draft.notes[i] ?? '' })),
    titles: draft.titles,
    issues,
    // 말만 고치는 동안 사람이 제목을 바꿨을 수 있다
    title: says === undefined ? 0 : (deps.episodes.get(episodeId).short?.video?.title ?? 0),
  };
  deps.episodes.shortMade(episodeId, job.id, video);
  return { episodeId, seconds: made.seconds };
}

interface Writing {
  readonly deps: ShortHandlerDeps;
  readonly row: EpisodeRow;
  readonly main: EpisodeVisual;
  readonly charsPerSec: number;
  readonly look: (visual: EpisodeVisual) => Promise<Inspection>;
  readonly ctx: JobContext;
}

/** 쓰고, 다른 세션이 보고, 지적이 있으면 고친다. 본편의 영상 검증과 같은 횟수까지 고치고 남은 것은 사람에게 보인다. */
async function writeChecked(w: Writing, check: boolean): Promise<{ readonly draft: ShortDraft; readonly issues: string[] }> {
  let draft = await write(w, shortPrompt(w.row));
  if (!check) {
    return { draft, issues: [] };
  }
  for (let fixes = 0; ; fixes++) {
    w.ctx.emit('INFO', '쇼츠의 정지 화면을 검증합니다.');
    const findings = await review(w, draft.visual);
    if (findings === null) {
      return { draft, issues: ['AI 검증을 끝내지 못했습니다. 쇼츠를 직접 확인하세요.'] };
    }
    if (findings.length === 0 || fixes === REVIEW_FIXES_MAX) {
      return { draft, issues: findings.map((f) => issueText(draft.visual, f)) };
    }
    w.ctx.emit('INFO', `쇼츠의 지적 ${findings.length}개를 고칩니다.`);
    draft = await write(w, shortRepairPrompt(draft, dirOf(w.row), findings));
  }
}

const dirOf = (row: EpisodeRow) => `${episodeDir(row.number)}/${SHORT_DIR}`.replaceAll('\\', '/');

/** 사람에게는 장면 id 대신 몇 번째 문장인지로 보인다. */
function issueText(visual: EpisodeVisual, f: ReviewFinding): string {
  const index = visual.scenes.findIndex((s) => s.id === f.scene);
  const before = visual.scenes.slice(0, Math.max(0, index)).reduce((n, s) => n + s.beats.length, 0);
  return f.beat === null || index < 0 ? f.reason : `${before + f.beat}번째 문장: ${f.reason}`;
}

/** 쇼츠를 짠 세션과 다른 새 세션이 정지 화면을 본다. 결과를 남기지 않으면 null. */
async function review({ deps, row, look, ctx }: Writing, visual: EpisodeVisual): Promise<readonly ReviewFinding[] | null> {
  const inspection = await look(visual);
  let found: readonly ReviewFinding[] | null = null;
  const { append, prompt } = reviewPrompt(row, visual, dirOf(row), inspection);
  const run = await deps.runClaude(
    reviewRequest({
      cwd: deps.projects.dirOf(row.projectId),
      prompt: `${SHORT_REVIEW_NOTE}\n\n${prompt}`,
      appendSystemPrompt: append,
      model: deps.config.model,
      effort: deps.config.effort,
      server: createReviewServer({ inspection, save: (result) => (found = result.findings.filter(fixable)) }),
      signal: ctx.signal,
      onActivity: ctx.emit,
    }),
  );
  ctx.noteRun(run);
  return found;
}

async function write({ deps, row, main, charsPerSec, look, ctx }: Writing, prompt: string): Promise<ShortDraft> {
  let draft: ShortDraft | null = null;
  const run = await deps.runClaude(
    shortRequest({
      cwd: deps.projects.dirOf(row.projectId),
      prompt,
      appendSystemPrompt: shortSystemAppend(row, main),
      model: deps.config.model,
      effort: deps.config.effort,
      server: createShortServer({ visual: main, charsPerSec, look: async (v) => overlapsOf(await look(v)), save: (d) => (draft = d) }),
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

const overlapsOf = ({ findings }: Inspection) =>
  findings.filter((f) => f.kind === 'OVERLAP').map((f) => `${f.scene} 박자 ${f.beat}: ${f.reason} ${f.suggestion}`);

/** 지금 쇼츠의 말만 바꾼 것. */
function reworded(row: EpisodeRow, says: readonly string[]): ShortDraft {
  const old = row.short?.video ?? null;
  if (old === null) {
    throw new Error('고칠 쇼츠가 없습니다. 쇼츠를 다시 만드세요.');
  }
  let i = 0;
  const scenes = old.visual.scenes.map((s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, say: says[i++] ?? b.say })) }));
  return { visual: { ...old.visual, scenes }, notes: old.beats.map((b) => b.note), titles: old.titles, sceneIds: [] };
}
