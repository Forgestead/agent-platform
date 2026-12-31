import { actOf, EVENT_DELAY } from '../../stage/data.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { bass, bell, boom, drums, Mix, MIX_RATE, motor, ping, powerDown, random, tick, whoosh } from './synth.ts';
import type { Timeline } from './timeline.ts';
import type { Pcm } from './wav.ts';

/**
 * 영상의 소리: 배경 음악(시간표의 분위기를 따라 세지고 멎는다), 화면에서 일어나는 일의 효과음, 내레이션.
 * 말하는 동안에는 음악을 낮춘다. 효과음의 시각은 그리개가 그 일을 그리는 시각과 같은 값(`EVENT_DELAY`)을 쓴다.
 */

/** 120bpm 의 16분음표. */
const STEP = 0.125;
const ROOTS = [41.2, 41.2, 49, 36.7];
const ARP = [1, 1.5, 2, 2.4, 3, 2.4, 2, 1.5];
/** 말소리의 목표 크기(소리가 나는 곳의 RMS). */
const VOICE_LEVEL = 0.16;
/** 말하는 동안 음악과 효과음을 이만큼 줄인다. */
const DUCK = 0.62;
/** 전원이 꺼지거나 고장 난 뒤 음악이 멎는 시간. */
const HUSH_SEC = 1.6;

/** 음악의 세기가 바뀌는 구간 [시작, 끝, 세기]. 뒤의 것이 앞의 것을 덮는다. */
type Mood = readonly [number, number, number];

export function moods(visual: EpisodeVisual, timeline: Timeline): Mood[] {
  const out: Mood[] = [[0, timeline.total, 0.45]];
  visual.scenes.forEach((scene, i) => {
    const time = timeline.scenes[i]!;
    if (scene.world == null) {
      return;
    }
    out.push([time.start, time.end, 0.8]);
    scene.beats.forEach((beat, k) => {
      const at = time.beats[k]!;
      const name = beat.shot == null ? null : actOf(scene.world?.model, beat.shot);
      if (name === 'spin' || name === 'dive' || name === 'rush' || name === 'fill') {
        out.push([at.start, at.end, 1.05]);
      } else if (name === 'off' || name === 'fail') {
        const from = at.start + EVENT_DELAY[name]!;
        out.push([from, Math.min(time.end, Math.max(at.end, from + HUSH_SEC)), 0]);
      }
    });
  });
  // 마지막은 음악을 거두어 끝을 알린다
  out.push([timeline.total - 1.2, timeline.total, 0]);
  return out;
}

function levelAt(list: readonly Mood[], t: number): number {
  return list.reduce((level, [from, to, v]) => (t >= from && t < to ? v : level), 0);
}

function addMusic(mix: Mix, list: readonly Mood[]): void {
  for (let i = 0; i * STEP < mix.seconds; i++) {
    const t = i * STEP;
    const level = levelAt(list, t);
    if (level === 0) {
      continue;
    }
    const root = ROOTS[Math.floor(t / 4) % ROOTS.length]!;
    if (i % 4 === 0 && level > 0.5) {
      mix.add(t, drums.kick, 0.34 * level);
    }
    mix.add(t, bass(root * 2), 0.085 * level * (i % 4 === 0 ? 0.4 : 1));
    mix.add(t, bell(root * 8 * ARP[i % 8]!), 0.032 * level, [-0.6, 0.6, -0.3, 0.3][i % 4]);
    if (i % 2 === 1 && level > 0.5) {
      mix.add(t, drums.hat, 0.05 * level, 0.2);
    }
  }
  const pad: readonly (readonly [number, number])[] = [
    [41.2, 0],
    [61.7, 1],
    [82.4, 2],
    [123.5, 3],
  ];
  const step = (Math.PI * 2) / MIX_RATE;
  for (let i = 0; i < mix.left.length; i++) {
    let v = 0;
    for (const [hz, phase] of pad) {
      v += Math.sin(step * hz * i + phase) * (0.6 + 0.4 * Math.sin(step * 0.07 * i + phase));
    }
    v *= 0.0225 * Math.min(1, i / (0.6 * MIX_RATE));
    mix.left[i]! += v;
    mix.right[i]! += v;
  }
}

function addEffects(mix: Mix, visual: EpisodeVisual, timeline: Timeline): void {
  const next = random(5);
  mix.add(0, boom(1.6, 45), 0.35);
  visual.scenes.forEach((scene, i) => {
    const time = timeline.scenes[i]!;
    const world = scene.world != null;
    if (time.start > 0.5) {
      mix.add(time.start - 0.75, whoosh(0.8, i + 1), world ? 0.24 : 0.1);
      if (world) {
        mix.add(time.start + 0.03, boom(1.3, 48), 0.4);
      }
    }
    scene.beats.forEach((beat, k) => {
      const { start, end } = time.beats[k]!;
      if (beat.overlay?.kind === 'number') {
        for (let n = 0; n < 16; n++) {
          mix.add(start + 0.1 + 1.1 * (n / 16) ** 1.6, tick(), 0.07);
        }
      } else if (beat.overlay?.kind === 'punch') {
        mix.add(start + 0.08, boom(0.7, 60), 0.22);
      }
      if (beat.shot != null) {
        const name = actOf(scene.world?.model, beat.shot);
        shotSound(mix, name, start + (EVENT_DELAY[name] ?? 0), end, next);
      }
    });
  });
}

function shotSound(mix: Mix, name: string, at: number, end: number, next: () => number): void {
  const length = Math.max(0.6, end - at);
  switch (name) {
    case 'off':
    case 'fail':
      mix.add(at - 0.02, boom(2.2), 0.65);
      mix.add(at, powerDown(), 0.38);
      for (let j = 0; j < 34; j++) {
        mix.add(at + 0.15 + next() * 1.2, ping(1500 + next() * 3500), 0.02, next() * 1.6 - 0.8);
      }
      break;
    case 'read':
    case 'burst':
      mix.add(at - 0.8, whoosh(0.8, 31), 0.16);
      mix.add(at, boom(1.5, 55), 0.6);
      for (let j = 0; j < 14; j++) {
        mix.add(at + 0.05 + j * 0.07, ping(1200 * 2 ** (j / 12)), 0.05, j % 2 === 0 ? 0.5 : -0.5);
      }
      break;
    case 'spin':
      mix.add(at, motor(length + 0.6), 0.05);
      mix.add(at + 0.4, whoosh(0.8, 32), 0.14);
      break;
    case 'dive':
    case 'enter':
      mix.add(at + 0.1, whoosh(1.3, 33), 0.3);
      mix.add(at + 1.4, boom(2, 38), 0.5);
      break;
    case 'fill':
    case 'rebuild':
      for (let j = 0; j < 24; j++) {
        mix.add(at + 0.3 + (j / 24) * length * 0.75, ping((name === 'fill' ? 700 : 520) + 38 * (j % 12)), 0.03, next() * 1.4 - 0.7);
      }
      break;
    case 'item':
    case 'top':
    case 'storage':
    case 'many':
      mix.add(at, whoosh(0.7, 34), 0.12);
      break;
  }
}

/** 말소리를 고른 크기로 맞춘 한 줄(48kHz). 소리가 없으면(키가 없는 영상) 그대로 정적이다. */
function voiceTrack(voice: Pcm, length: number): Float32Array {
  const out = new Float32Array(length);
  let sum = 0;
  let loud = 0;
  for (let i = 0; i < length; i++) {
    const at = (i * voice.sampleRate) / MIX_RATE;
    const k = Math.floor(at);
    const a = voice.samples[k] ?? 0;
    const v = (a + ((voice.samples[k + 1] ?? a) - a) * (at - k)) / 32768;
    out[i] = v;
    if (Math.abs(v) > 0.02) {
      sum += v * v;
      loud++;
    }
  }
  if (loud > 0) {
    const gain = VOICE_LEVEL / Math.sqrt(sum / loud);
    for (let i = 0; i < length; i++) {
      out[i]! *= gain;
    }
  }
  return out;
}

export interface Stereo {
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export function buildSound(visual: EpisodeVisual, timeline: Timeline, voice: Pcm): Stereo {
  const mix = new Mix(timeline.total);
  addMusic(mix, moods(visual, timeline));
  addEffects(mix, visual, timeline);
  const { left, right } = mix;
  const say = voiceTrack(voice, left.length);
  // 말이 시작되면 빠르게 낮추고, 멎으면 천천히 되돌린다
  let talk = 0;
  for (let i = 0; i < left.length; i++) {
    const on = Math.abs(say[i]!) > 0.03 ? 1 : 0;
    talk += (on - talk) * (on > talk ? 0.002 : 0.00006);
    const duck = 0.9 * (1 - DUCK * Math.min(1, talk * 1.6));
    const v = say[i]! * 1.3;
    left[i] = Math.tanh(left[i]! * duck + v) * 0.92;
    right[i] = Math.tanh(right[i]! * duck + v) * 0.92;
  }
  return { left, right };
}
