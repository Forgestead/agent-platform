import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { EpisodeVisual } from '../api/visual.ts';
import { captionCues, type Chapter, chapters, toSrt } from './captions.ts';
import { type FrameResult, renderFrames } from './frames.ts';
import type { CoverInfo } from './page.ts';
import { segmentsOf } from './segments.ts';
import { buildSound } from './sound.ts';
import type { SpeechEngine } from './speech.ts';
import { prepareStage } from './stage-bundle.ts';
import { MIX_RATE } from './synth.ts';
import { buildTimeline, type Timeline } from './timeline.ts';
import { checkVisual } from './visual-check.ts';
import { encodeStereo, encodeWav, parseWav, type Pcm, pcmSeconds, placeClips, tighten } from './wav.ts';

/**
 * 영상 한 편 만들기: 검사 -> 박자마다 음성(캐시) -> 시간표 -> 음악, 효과음과 섞은 소리 -> 장면 쪽 찍기와 묶기 -> 자막, 썸네일 바탕.
 * 결과 파일은 `outDir` 에 놓인다: `episode.mp4`, `narration.wav`, `captions.srt`, `poster.png`, 음성 캐시 `speech/`,
 * 장면 조각 캐시 `segments/`. 다시 만들 때는 바뀐 장면만 찍는다.
 */

export interface RenderOptions {
  readonly visual: EpisodeVisual;
  readonly cover: CoverInfo;
  readonly speech: SpeechEngine;
  readonly outDir: string;
  readonly browserPath: string;
  readonly ffmpegPath: string;
  readonly signal: AbortSignal;
  readonly onProgress?: (step: RenderStep, ratio: number) => void;
}

export type RenderStep = 'speech' | 'frames';

export interface RenderResult extends FrameResult {
  readonly videoPath: string;
  readonly audioPath: string;
  readonly captionsPath: string;
  readonly posterPath: string;
  readonly seconds: number;
  readonly chapters: readonly Chapter[];
  readonly timeline: Timeline;
}

export class VisualProblemError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`화면 설계에 고칠 것이 있습니다:\n- ${problems.join('\n- ')}`);
  }
}

export async function renderEpisode(options: RenderOptions): Promise<RenderResult> {
  const { visual, outDir } = options;
  const problems = checkVisual(visual);
  if (problems.length > 0) {
    throw new VisualProblemError(problems);
  }
  await mkdir(join(outDir, 'speech'), { recursive: true });
  if (visual.scenes.some((s) => s.world != null)) {
    await prepareStage(() => mkdtempSync(join(tmpdir(), 'va-stage-')));
  }

  const beats = visual.scenes.flatMap((scene) => scene.beats);
  const unread = new Set(beats.map((b) => b.say).filter((say) => !existsSync(speechFile(options.speech, say, join(outDir, 'speech')))));
  options.speech.require?.([...unread]);
  let done = 0;
  const clips: Pcm[][] = [];
  for (const scene of visual.scenes) {
    const row: Pcm[] = [];
    for (const beat of scene.beats) {
      row.push(tighten(await speak(options.speech, beat.say, join(outDir, 'speech'), options.signal)));
      options.onProgress?.('speech', ++done / beats.length);
    }
    clips.push(row);
  }

  const durations = clips.map((row) => row.map(pcmSeconds));
  const timeline = buildTimeline(visual, durations);
  const audioPath = join(outDir, 'narration.wav');
  const placed = timeline.scenes.flatMap((scene, i) => scene.beats.map((b, k) => ({ at: b.start, pcm: clips[i]![k]! })));
  const sound = buildSound(visual, timeline, placeClips(timeline.total, placed));
  await writeFile(audioPath, encodeStereo(sound.left, sound.right, MIX_RATE));

  const captionsPath = join(outDir, 'captions.srt');
  await writeFile(captionsPath, toSrt(captionCues(visual, timeline)), 'utf8');

  const videoPath = join(outDir, 'episode.mp4');
  const posterPath = join(outDir, 'poster.png');
  const frames = await renderFrames({
    segments: segmentsOf(visual, durations, options.cover),
    segmentsDir: join(outDir, 'segments'),
    audioPath,
    outPath: videoPath,
    posterPath,
    browserPath: options.browserPath,
    ffmpegPath: options.ffmpegPath,
    signal: options.signal,
    onProgress: (r) => options.onProgress?.('frames', r),
  });
  return {
    videoPath,
    audioPath,
    captionsPath,
    posterPath,
    seconds: timeline.total,
    chapters: chapters(timeline),
    timeline,
    ...frames,
  };
}

function speechFile(engine: SpeechEngine, text: string, cacheDir: string): string {
  const key = createHash('sha256').update(`${engine.voiceKey}\n${text}`).digest('hex').slice(0, 24);
  return join(cacheDir, `${key}.wav`);
}

/** 박자 음성. 같은 목소리와 글이면 캐시(`speech/<해시>.wav`)를 다시 쓴다(화면만 고쳐 다시 만들 때 키를 아낀다). */
async function speak(engine: SpeechEngine, text: string, cacheDir: string, signal: AbortSignal): Promise<Pcm> {
  const file = speechFile(engine, text, cacheDir);
  if (existsSync(file)) {
    return parseWav(new Uint8Array(await readFile(file)));
  }
  const pcm = await engine.synthesize(text, signal);
  await writeFile(file, encodeWav(pcm));
  return pcm;
}
