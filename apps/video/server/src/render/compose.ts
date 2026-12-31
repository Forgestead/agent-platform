import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { MusicName } from '../api/looks.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { buildSound, type Stereo } from './sound.ts';
import type { SpeechEngine } from './speech.ts';
import { prepareStage } from './stage-bundle.ts';
import { buildTimeline, type Timeline } from './timeline.ts';
import { checkVisual } from './visual-check.ts';
import { encodeWav, parseWav, type Pcm, pcmSeconds, placeClips, tighten } from './wav.ts';

/**
 * 찍기 전까지의 일: 검사 -> 박자마다 음성(캐시) -> 시간표 -> 음악, 효과음과 섞은 소리. 영상 만들기와 영상 검증이 함께 쓴다.
 * 검증이 만든 음성은 `speech/` 에 남아 영상을 만들 때 다시 부르지 않는다.
 */
export interface ComposeOptions {
  readonly visual: EpisodeVisual;
  readonly speech: SpeechEngine;
  readonly outDir: string;
  readonly signal: AbortSignal;
  readonly music?: MusicName | null;
  /** 본편의 장면을 옮긴 세로 쇼츠. */
  readonly tall?: boolean | undefined;
  readonly onSpeech?: (ratio: number) => void;
}

export interface Composed {
  /** 박자마다의 말소리. `clips[장면][박자]`. */
  readonly clips: readonly (readonly Pcm[])[];
  readonly durations: readonly (readonly number[])[];
  readonly timeline: Timeline;
  readonly sound: Stereo;
}

export class VisualProblemError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`화면 설계에 고칠 것이 있습니다:\n- ${problems.join('\n- ')}`);
  }
}

export async function composeEpisode(options: ComposeOptions): Promise<Composed> {
  const { visual } = options;
  const problems = checkVisual(visual, options.tall);
  if (problems.length > 0) {
    throw new VisualProblemError(problems);
  }
  const dir = join(options.outDir, 'speech');
  await mkdir(dir, { recursive: true });
  if (visual.scenes.some((s) => s.world != null)) {
    await prepareStage(() => mkdtempSync(join(tmpdir(), 'va-stage-')));
  }

  const beats = visual.scenes.flatMap((scene) => scene.beats);
  const unread = new Set(beats.map((b) => b.say).filter((say) => !existsSync(speechFile(options.speech, say, dir))));
  options.speech.require?.([...unread]);
  let done = 0;
  const clips: Pcm[][] = [];
  for (const scene of visual.scenes) {
    const row: Pcm[] = [];
    for (const beat of scene.beats) {
      row.push(tighten(await speak(options.speech, beat.say, dir, options.signal)));
      options.onSpeech?.(++done / beats.length);
    }
    clips.push(row);
  }

  const durations = clips.map((row) => row.map(pcmSeconds));
  const timeline = buildTimeline(visual, durations);
  const placed = timeline.scenes.flatMap((scene, i) => scene.beats.map((b, k) => ({ at: b.start, pcm: clips[i]![k]! })));
  return {
    clips,
    durations,
    timeline,
    sound: buildSound(visual, timeline, placeClips(timeline.total, placed), options.music ?? undefined),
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
