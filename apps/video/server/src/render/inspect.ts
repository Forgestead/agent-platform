import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { TextBox } from '../../stage/data.ts';
import type { ReviewFinding } from '../api/review.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { type Composed, composeEpisode } from './compose.ts';
import { retryStalled, seek, StageBrowser, within } from './frames.ts';
import { labelProblems } from './label-check.ts';
import { loudness, silences } from './loudness.ts';
import type { CoverInfo } from './page.ts';
import { type Segment, segmentsOf } from './segments.ts';
import type { SpeechEngine } from './speech.ts';
import { MIX_RATE } from './synth.ts';
import { FPS } from './theme.ts';
import type { BeatTime } from './timeline.ts';
import { hasSound } from './wav.ts';

/**
 * 영상을 찍기 전에 살펴볼 것: 박자마다의 정지 화면과, 프로그램이 잴 수 있는 지적(이름의 겹침, 글 넘침, 침묵, 소리 크기).
 * 정지 화면은 영상과 같은 쪽(`segmentsOf`)을 찍으므로 완성된 영상의 그 순간과 같다.
 */
export interface InspectOptions {
  readonly visual: EpisodeVisual;
  readonly cover: CoverInfo;
  readonly speech: SpeechEngine;
  readonly outDir: string;
  readonly browserPath: string;
  readonly signal: AbortSignal;
  /** 정지 화면을 찍을 장면 id. 소리는 늘 영상 전체를 잰다. */
  readonly scenes: ReadonlySet<string>;
}

export interface Still {
  readonly scene: string;
  /** 박자(1부터). */
  readonly beat: number;
  /** 편 폴더 기준 파일. */
  readonly file: string;
}

export interface Inspection {
  readonly stills: readonly Still[];
  readonly findings: readonly ReviewFinding[];
  /** 문제인지 눈으로 봐야 하는 것(화면 가장자리에 걸린 이름). 카메라가 다가가면 옆의 이름은 걸리기도 한다. */
  readonly hints: readonly string[];
}

/** 정지 화면을 두는 폴더(편 폴더 안). 검증할 때마다 비운다. */
export const REVIEW_DIR = 'review';
/** 박자 안에서 찍는 때(비율). 3D 는 카메라가 움직여 두 번 찍는다. */
const WORLD_AT = [0.35, 0.85];
const FLAT_AT = [0.85];
/** 장면의 끝은 번지며 넘어가고 얹은 글이 걷힌다. */
const LEAVE_SEC = 0.45;

const LONG_SILENCE_SEC = 2;
/** 유튜브는 -14 LUFS 에 맞춰 줄이기만 한다. 이보다 작으면 다른 영상보다 작게 들린다. */
const LOUDNESS = { min: -20, max: -9 } as const;

export async function inspectEpisode(options: InspectOptions): Promise<Inspection> {
  const { visual, outDir, signal } = options;
  const composed = await composeEpisode({ ...options, music: options.cover.music ?? null, tall: options.cover.tall });
  const dir = join(outDir, REVIEW_DIR);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  const stills: Still[] = [];
  const findings: ReviewFinding[] = [];
  const hints: string[] = [];
  const browser = new StageBrowser(options.browserPath, options.cover.tall);
  try {
    for (const segment of segmentsOf(visual, composed.durations, options.cover)) {
      const index = visual.scenes.findIndex((s) => s.id === segment.sceneId);
      if (index < 0 || !options.scenes.has(segment.sceneId!)) {
        continue;
      }
      const shots = await retryStalled(browser, () => shoot(browser, segment, index, composed, dir, signal, options.cover.tall));
      stills.push(...shots.stills);
      findings.push(...shots.findings);
      hints.push(...shots.hints);
    }
  } finally {
    await browser.close();
  }
  return { stills, findings: [...findings, ...soundFindings(visual, composed, options.speech)], hints };
}

async function shoot(
  browser: StageBrowser,
  segment: Segment,
  index: number,
  { timeline }: Composed,
  dir: string,
  signal: AbortSignal,
  tall = false,
): Promise<Inspection> {
  const scene = timeline.scenes[index]!;
  const { page, overflow } = await browser.load(segment.html, scene.id);
  // 쪽의 시각은 그 쪽의 첫 장면부터 센다
  const shift = segment.from / FPS - scene.start;
  const stills: Still[] = [];
  const findings: ReviewFinding[] = [];
  const hints: string[] = [];
  for (const [k, beat] of scene.beats.entries()) {
    const overlaps = new Map<string, string>();
    for (const [n, at] of momentsOf(beat, scene.world, scene.end).entries()) {
      if (signal.aborted) {
        throw new Error('영상 검증을 멈췄습니다.');
      }
      await seek(page, at + shift);
      const file = `${REVIEW_DIR}/${String(index + 1).padStart(2, '0')}-${k + 1}-${n + 1}.jpg`;
      await writeFile(join(dir, '..', file), await within(page.screenshot({ type: 'jpeg', quality: 82 })));
      stills.push({ scene: scene.id, beat: k + 1, file });
      if (!scene.world) {
        continue;
      }
      const boxes = await within(page.evaluate(() => (globalThis as unknown as { __stage: { boxes: () => TextBox[] } }).__stage.boxes()));
      const found = labelProblems(boxes, tall);
      for (const pair of found.overlaps) {
        overlaps.set(pair, file);
      }
      if (found.cuts.length > 0) {
        hints.push(`${file}: 이름 ${found.cuts.join(', ')}이 화면 가장자리에 걸린다`);
      }
    }
    if (overlaps.size > 0) {
      findings.push({
        scene: scene.id,
        beat: k + 1,
        kind: 'OVERLAP',
        reason: `${[...overlaps.keys()].join(', ')}이 겹쳐 읽을 수 없습니다.`,
        suggestion: '이름을 짧게 줄이거나, 이 박자의 샷을 바꾸거나, 얹은 글을 다른 박자로 옮긴다.',
        still: [...overlaps.values()][0]!,
      });
    }
  }
  if (overflow.length > 0) {
    findings.push({
      scene: scene.id,
      beat: null,
      kind: 'CUT',
      reason: `글자를 줄여도 자리에 넘쳐 잘리는 요소: ${overflow.join(', ')}`,
      suggestion: '요소를 넓히거나 글을 줄인다.',
      still: stills.at(-1)?.file ?? null,
    });
  }
  return { stills, findings, hints };
}

export function momentsOf(beat: BeatTime, world: boolean, sceneEnd: number): number[] {
  const last = Math.max(beat.start, Math.min(beat.end, sceneEnd - LEAVE_SEC));
  return (world ? WORLD_AT : FLAT_AT).map((r) => Math.min(last, beat.start + (beat.end - beat.start) * r));
}

/** 소리의 지적. 음성 키가 없어 소리 없이 만드는 영상은 말소리를 재지 않는다. */
export function soundFindings(visual: EpisodeVisual, composed: Composed, speech: Pick<SpeechEngine, 'voiceKey'>): ReviewFinding[] {
  const { timeline, sound, clips } = composed;
  const out: ReviewFinding[] = [];
  for (const [from, to] of silences(sound, MIX_RATE, LONG_SILENCE_SEC)) {
    const index = Math.max(
      0,
      timeline.scenes.findLastIndex((s) => s.start <= from),
    );
    const beat = Math.max(
      0,
      timeline.scenes[index]!.beats.findLastIndex((b) => b.start <= from),
    );
    out.push({
      scene: visual.scenes[index]!.id,
      beat: beat + 1,
      kind: 'SILENCE',
      reason: `${(to - from).toFixed(1)}초 동안 아무 소리도 나지 않습니다.`,
      suggestion: '이 박자의 hold 를 줄이거나 말을 넣는다.',
      still: null,
    });
  }
  if (speech.voiceKey.startsWith('silent:')) {
    return out;
  }
  clips.forEach((row, i) =>
    row.forEach((clip, k) => {
      if (!hasSound(clip)) {
        out.push({
          scene: visual.scenes[i]!.id,
          beat: k + 1,
          kind: 'LEVEL',
          reason: '이 문장의 목소리가 비어 있습니다.',
          suggestion: '문장을 조금 바꿔 다시 만드세요.',
          still: null,
        });
      }
    }),
  );
  const lufs = loudness(sound, MIX_RATE);
  if (lufs < LOUDNESS.min || lufs > LOUDNESS.max) {
    out.push({
      scene: null,
      beat: null,
      kind: 'LEVEL',
      reason: `영상의 소리가 너무 ${lufs < LOUDNESS.min ? '작습니다' : '큽니다'}(${Number.isFinite(lufs) ? lufs.toFixed(1) : '-70 아래'} LUFS).`,
      suggestion: '목소리를 바꾸거나 직접 들어 보고 정하세요.',
      still: null,
    });
  }
  return out;
}
