import type { EpisodeVisual, VisualScene } from '../api/visual.ts';
import { parseRef } from './geometry.ts';
import { FPS } from './theme.ts';

/**
 * 시간표: 박자마다 음성 길이를 받아 장면, 박자, 요소의 나타남, 강조, 사라짐 시각(초)을 정한다.
 * 장면 쪽(`page.ts`)은 이 시각으로 그리고, 프레임 찍기(`frames.ts`)는 움직이는 구간만 찍는다.
 *
 * - 맨 앞에 제목 화면(`COVER_SEC`)이 온다. 첫 장면이 3D 면 제목 화면 없이 바로 시작한다.
 * - 장면은 `LEAD_SEC` 뒤 첫 박자가 시작하고, 박자 사이는 `GAP_SEC`, 마지막 박자 뒤는 `TAIL_SEC` 다. 박자의 `hold` 만큼 말 없이 더 머문다.
 * - 장면의 끝은 프레임에 맞춰 올린다. 장면마다 따로 찍어 이어 붙이므로(`segments.ts`) 길이가 프레임의 배수여야 한다.
 * - 박자의 show 에 없는 요소는 장면 시작에 나타난다. 부분만 나오는 요소는 처음 부분이 나올 때 틀이 나타나고,
 *   show 에 없는 부분은 틀과 함께 나타난다.
 * - focus 는 그 박자 동안(음성 시작부터 다음 박자 시작까지) 강조한다. hide 는 그 박자 시작에 사라진다.
 */

export const COVER_SEC = 3;
export const LEAD_SEC = 0.35;
export const GAP_SEC = 0.2;
export const TAIL_SEC = 0.5;
/** 나타남, 사라짐, 강조, 장면 바뀜이 움직이는 시간. 이 구간만 프레임을 새로 찍는다. */
export const ANIM_SEC = 0.6;

export interface BeatTime {
  readonly start: number;
  readonly end: number;
  /** 음성 길이(초). 음성은 `start` 에 시작한다. */
  readonly speech: number;
}

/** 요소나 부분 하나의 시각. */
export interface Cue {
  readonly appear: number;
  /** 사라지는 시각. 장면 끝까지 남으면 null. */
  readonly disappear: number | null;
  /** 강조 구간들 [시작, 끝]. */
  readonly focus: readonly (readonly [number, number])[];
}

export interface SceneTime {
  readonly id: string;
  readonly heading: string | null;
  /** 3D 장면(카메라가 늘 움직인다). */
  readonly world: boolean;
  readonly start: number;
  readonly end: number;
  readonly beats: readonly BeatTime[];
  /** 요소 id 나 부분 id -> 시각. 부분은 박자에 나온 것만 있다(없으면 틀을 따른다). */
  readonly cues: ReadonlyMap<string, Cue>;
}

export interface Timeline {
  readonly cover: { readonly start: 0; readonly end: number };
  readonly scenes: readonly SceneTime[];
  readonly total: number;
}

/** 박자 음성 길이 표: `durations[장면][박자]`(초). */
export function buildTimeline(visual: EpisodeVisual, durations: readonly (readonly number[])[]): Timeline {
  if (durations.length !== visual.scenes.length) {
    throw new Error(`음성 길이 표의 장면 수(${durations.length})가 화면 설계(${visual.scenes.length})와 다릅니다.`);
  }
  const cover = coverSec(visual);
  let t = cover;
  const scenes = visual.scenes.map((scene, i) => {
    const s = sceneTime(scene, durations[i]!, t);
    t = s.end;
    return s;
  });
  return { cover: { start: 0, end: cover }, scenes, total: t };
}

/** 제목 화면의 길이. 3D 로 시작하는 영상은 첫 화면부터 눈을 붙잡도록 두지 않는다. */
export function coverSec(visual: EpisodeVisual): number {
  return visual.scenes[0]?.world == null ? COVER_SEC : 0;
}

/** 프레임에 맞춘 장면 끝. `start` 는 이미 프레임에 맞아 있다(소수 오차는 한 프레임으로 치지 않는다). */
function frameEnd(start: number, end: number): number {
  return (Math.round(start * FPS) + Math.ceil((end - start) * FPS - 1e-6)) / FPS;
}

function sceneTime(scene: VisualScene, speech: readonly number[], start: number): SceneTime {
  if (speech.length !== scene.beats.length) {
    throw new Error(`장면 ${scene.id} 의 음성 길이 수(${speech.length})가 박자 수(${scene.beats.length})와 다릅니다.`);
  }
  let t = start + LEAD_SEC;
  const beats: BeatTime[] = speech.map((sec, i) => {
    const spoken = t + sec + (scene.beats[i]!.hold ?? 0);
    const b = { start: t, end: i === speech.length - 1 ? frameEnd(start, spoken + TAIL_SEC) : spoken + GAP_SEC, speech: sec };
    t = b.end;
    return b;
  });
  const end = t;

  // 요소와 부분이 처음 나오는 박자 시각
  const firstShow = new Map<string, number>();
  scene.beats.forEach((beat, i) => {
    for (const ref of beat.show) {
      if (!firstShow.has(ref)) {
        firstShow.set(ref, beats[i]!.start);
      }
    }
  });
  const cues = new Map<string, Cue>();
  const appearOf = (id: string): number => {
    const own = firstShow.get(id);
    const parts = [...firstShow.entries()].filter(([ref]) => ref !== id && parseRef(ref).id === id).map(([, at]) => at);
    if (own === undefined && parts.length === 0) {
      return start;
    }
    return Math.min(own ?? Infinity, ...parts);
  };
  const disappearOf = (ref: string, appear: number): number | null => {
    const i = scene.beats.findIndex((b, k) => beats[k]!.start >= appear && b.hide.includes(ref));
    return i < 0 ? null : beats[i]!.start;
  };
  const focusOf = (ref: string): [number, number][] =>
    scene.beats.flatMap((b, i) => (b.focus.includes(ref) ? [[beats[i]!.start, beats[i]!.end] as [number, number]] : []));

  for (const el of scene.elements) {
    const appear = appearOf(el.id);
    cues.set(el.id, { appear, disappear: disappearOf(el.id, appear), focus: focusOf(el.id) });
  }
  // 박자에 나온 부분(show, focus, hide 어디든)
  const partRefs = new Set(scene.beats.flatMap((b) => [...b.show, ...b.focus, ...b.hide]).filter((r) => r.includes('.')));
  for (const ref of partRefs) {
    const parent = cues.get(parseRef(ref).id);
    if (parent === undefined) {
      continue;
    }
    const appear = firstShow.get(ref) ?? parent.appear;
    cues.set(ref, { appear, disappear: disappearOf(ref, appear), focus: focusOf(ref) });
  }
  return { id: scene.id, heading: scene.heading, world: scene.world != null, start, end, beats, cues };
}

/** 움직이는 구간들 [시작, 끝](겹침은 합치지 않는다). 프레임 찍기가 이 밖은 앞 프레임을 다시 쓴다. */
export function animationWindows(timeline: Timeline): [number, number][] {
  const out: [number, number][] = [[0, ANIM_SEC]];
  const add = (t: number) => out.push([t, t + ANIM_SEC]);
  for (const scene of timeline.scenes) {
    add(scene.start);
    if (scene.world) {
      out.push([scene.start, scene.end]);
    }
    for (const cue of scene.cues.values()) {
      add(cue.appear);
      if (cue.disappear !== null) {
        add(cue.disappear);
      }
      for (const [a, b] of cue.focus) {
        add(a);
        add(b);
      }
    }
  }
  return out;
}

/** 프레임마다 새로 찍을지. 움직이는 구간 안이거나 바로 앞 프레임이 구간 안이었으면(멈춘 모습을 한 번 더) 찍는다. */
export function framesToCapture(timeline: Timeline, fps: number): boolean[] {
  const count = Math.ceil(timeline.total * fps - 1e-6);
  const moving = new Array<boolean>(count).fill(false);
  for (const [a, b] of animationWindows(timeline)) {
    const from = Math.max(0, Math.floor(a * fps));
    const to = Math.min(count - 1, Math.ceil(b * fps));
    for (let i = from; i <= to; i++) {
      moving[i] = true;
    }
  }
  return moving.map((m, i) => i === 0 || m || moving[i - 1] === true);
}
