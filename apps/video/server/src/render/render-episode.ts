import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { EpisodeVisual } from '../api/visual.ts';
import { captionCues, type Chapter, chapters, toSrt } from './captions.ts';
import { composeEpisode } from './compose.ts';
import { type FrameResult, renderFrames } from './frames.ts';
import type { CoverInfo } from './page.ts';
import { segmentsOf } from './segments.ts';
import type { SpeechEngine } from './speech.ts';
import { MIX_RATE } from './synth.ts';
import type { Timeline } from './timeline.ts';
import { encodeStereo } from './wav.ts';

/**
 * 영상 한 편 만들기: 음성과 시간표, 소리(`compose.ts`) -> 장면 쪽 찍기와 묶기 -> 자막, 썸네일 바탕.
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

export async function renderEpisode(options: RenderOptions): Promise<RenderResult> {
  const { visual, outDir } = options;
  const { durations, timeline, sound } = await composeEpisode({
    visual,
    speech: options.speech,
    outDir,
    signal: options.signal,
    music: options.cover.music ?? null,
    tall: options.cover.tall,
    onSpeech: (r) => options.onProgress?.('speech', r),
  });
  const audioPath = join(outDir, 'narration.wav');
  await writeFile(audioPath, encodeStereo(sound.left, sound.right, MIX_RATE));

  const captionsPath = join(outDir, 'captions.srt');
  await writeFile(captionsPath, toSrt(captionCues(visual, timeline)), 'utf8');

  const videoPath = join(outDir, 'episode.mp4');
  const posterPath = join(outDir, 'poster.png');
  const frames = await renderFrames({
    segments: segmentsOf(visual, durations, options.cover),
    tall: options.cover.tall ?? false,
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
