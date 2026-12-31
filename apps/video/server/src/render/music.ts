import type { MusicName } from '../api/looks.ts';
import { bass, bell, drums, Mix, MIX_RATE } from './synth.ts';

/** 시리즈마다 고르는 배경 음악. 모두 코드로 만들어 음원 저작권이 없고, 같은 입력이면 늘 같은 소리다. */

interface Score {
  /** 16분음표 하나(초). */
  readonly step: number;
  /** 네 박마다 바뀌는 밑음(Hz). */
  readonly roots: readonly number[];
  /** 밑음에 곱하는 가락(16분음표마다). 0 이면 쉰다. */
  readonly tune: readonly number[];
  /** 16분음표 열여섯 칸의 세기. */
  readonly kick: readonly number[];
  readonly hat: readonly number[];
  readonly bass: readonly number[];
  /** 바탕에 깔리는 화음(첫 밑음에 곱한다). */
  readonly pad: readonly number[];
  readonly padLevel: number;
  readonly bellLevel: number;
}

const beats = (text: string) => [...text.replaceAll(' ', '')].map((c) => Number(c) / 9);

export const SCORES: Readonly<Record<MusicName, Score>> = {
  // 120bpm
  pulse: {
    step: 0.125,
    roots: [41.2, 41.2, 49, 36.7],
    tune: [1, 1.5, 2, 2.4, 3, 2.4, 2, 1.5],
    kick: beats('9000 9000 9000 9000'),
    hat: beats('0909 0909 0909 0909'),
    bass: beats('4999 4999 4999 4999'),
    pad: [1, 1.5, 2, 3],
    padLevel: 1,
    bellLevel: 1,
  },
  // 132bpm, 박 사이를 미는 저음
  drive: {
    step: 60 / 132 / 4,
    roots: [36.7, 43.65, 32.7, 49],
    tune: [2, 0, 3, 2.4, 0, 2, 3, 3.6, 2, 0, 3, 4, 0, 3.6, 3, 2.4],
    kick: beats('9000 9000 9000 9003'),
    hat: beats('0090 0092 0090 0929'),
    bass: beats('0099 0099 0099 0999'),
    pad: [1, 1.5, 2.4],
    padLevel: 0.8,
    bellLevel: 0.9,
  },
  // 92bpm, 드문 북과 긴 여백
  night: {
    step: 60 / 92 / 4,
    roots: [32.7, 38.9, 43.65, 34.65],
    tune: [2, 0, 0, 3, 0, 0, 3.6, 0, 4, 0, 3, 0, 0, 2.4, 0, 0],
    kick: beats('9000 0000 0060 0000'),
    hat: beats('0000 9000 0000 9003'),
    bass: beats('9000 0060 0090 0000'),
    pad: [1, 1.2, 1.5, 2, 2.4],
    padLevel: 1.7,
    bellLevel: 1.5,
  },
  // 116bpm, 장조로 올라가는 가락
  quest: {
    step: 60 / 116 / 4,
    roots: [43.65, 32.7, 49, 36.7],
    tune: [1, 1.5, 2, 2.5, 3, 2.5, 3, 4, 2, 2.5, 3, 4, 5, 4, 3, 2.5],
    kick: beats('9000 0060 9000 0000'),
    hat: beats('0040 9040 0040 9044'),
    bass: beats('9060 9060 9060 9099'),
    pad: [1, 1.5, 2, 2.5],
    padLevel: 1.3,
    bellLevel: 1.1,
  },
  // 140bpm, 잘게 끊는 소리
  circuit: {
    step: 60 / 140 / 4,
    roots: [41.2, 46.25, 41.2, 30.87],
    tune: [4, 4, 0, 3, 0, 4, 2, 0, 4, 0, 6, 0, 3, 3, 0, 2],
    kick: beats('9000 0090 0090 0000'),
    hat: beats('9292 9292 9292 9999'),
    bass: beats('9009 0090 9009 0900'),
    pad: [1, 2, 3],
    padLevel: 0.6,
    bellLevel: 0.8,
  },
};

/** 음악을 깐다. `levelAt` 은 그 시각의 세기(0 이면 멎는다). */
export function addMusic(mix: Mix, name: MusicName, levelAt: (t: number) => number): void {
  const s = SCORES[name];
  const at = (list: readonly number[], i: number) => list[i % list.length]!;
  for (let i = 0; i * s.step < mix.seconds; i++) {
    const t = i * s.step;
    const level = levelAt(t);
    if (level === 0) {
      continue;
    }
    const root = at(s.roots, Math.floor(i / 32));
    if (at(s.kick, i) > 0 && level > 0.5) {
      mix.add(t, drums.kick, 0.34 * level * at(s.kick, i));
    }
    if (at(s.bass, i) > 0) {
      mix.add(t, bass(root * 2), 0.085 * level * at(s.bass, i));
    }
    if (at(s.tune, i) > 0) {
      mix.add(t, bell(root * 8 * at(s.tune, i)), 0.032 * level * s.bellLevel, [-0.6, 0.6, -0.3, 0.3][i % 4]);
    }
    if (at(s.hat, i) > 0 && level > 0.5) {
      mix.add(t, drums.hat, 0.05 * level * at(s.hat, i), 0.2);
    }
  }
  const step = (Math.PI * 2) / MIX_RATE;
  const pad = s.pad.map((k, phase) => [s.roots[0]! * k, phase] as const);
  for (let i = 0; i < mix.left.length; i++) {
    let v = 0;
    for (const [hz, phase] of pad) {
      v += Math.sin(step * hz * i + phase) * (0.6 + 0.4 * Math.sin(step * 0.07 * i + phase));
    }
    v *= 0.0225 * s.padLevel * Math.min(1, i / (0.6 * MIX_RATE));
    mix.left[i]! += v;
    mix.right[i]! += v;
  }
}

const SAMPLE_SEC = 8;

/** 고르기 전에 들어 보는 짧은 음악. */
export function musicSample(name: MusicName): { readonly left: Float32Array; readonly right: Float32Array } {
  const mix = new Mix(SAMPLE_SEC);
  addMusic(mix, name, (t) => (t < SAMPLE_SEC - 0.6 ? 1 : 0));
  const finish = (side: Float32Array) => side.map((v, i) => Math.tanh(v * 1.6) * Math.min(1, (SAMPLE_SEC - i / MIX_RATE) / 0.6));
  return { left: finish(mix.left), right: finish(mix.right) };
}
