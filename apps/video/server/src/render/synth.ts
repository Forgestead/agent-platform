/**
 * 음악과 효과음을 만드는 작은 신시사이저. 소리 파일을 쓰지 않아 저작권 걱정이 없고, 같은 입력이면 늘 같은 소리다.
 * 소리 하나는 -1~1 의 표본 줄(48kHz, 모노)이고 `Mix` 가 좌우로 나눠 쌓는다.
 */
export const MIX_RATE = 48_000;
const TAU = Math.PI * 2;

/** 씨앗으로 만드는 난수(mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Wave = (t: number, i: number) => number;

function make(seconds: number, wave: Wave): Float32Array {
  const out = new Float32Array(Math.max(1, Math.round(seconds * MIX_RATE)));
  for (let i = 0; i < out.length; i++) {
    out[i] = wave(i / MIX_RATE, i);
  }
  return out;
}

/** 한 극 저역 통과. `cutoff` 는 시각마다 달라져도 된다. */
function lowpass(input: Float32Array, cutoff: (t: number) => number): Float32Array {
  const out = new Float32Array(input.length);
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const k = 1 - Math.exp((-TAU * cutoff(i / MIX_RATE)) / MIX_RATE);
    y1 += (input[i]! - y1) * k;
    y2 += (y1 - y2) * k;
    out[i] = y2;
  }
  return out;
}

function noise(seconds: number, seed: number): Float32Array {
  const next = random(seed);
  return make(seconds, () => next() * 2 - 1);
}

/** 휙 지나가는 바람. 끝으로 갈수록 세지고 밝아진다. */
export function whoosh(seconds: number, seed = 1): Float32Array {
  const wind = lowpass(noise(seconds, seed), (t) => 250 + 3600 * (t / seconds) ** 2);
  const low = lowpass(wind, () => 160);
  return make(seconds, (t, i) => (wind[i]! - low[i]!) * 3.4 * (t / seconds) ** 2.4 * Math.min(1, (seconds - t) / 0.08));
}

/** 묵직한 한 방. */
export function boom(seconds = 1.8, hz = 42): Float32Array {
  const dust = lowpass(noise(seconds, 7), () => 600);
  let phase = 0;
  return make(seconds, (t, i) => {
    phase += (TAU * (110 * Math.exp(-t * 9) + hz)) / MIX_RATE;
    return Math.tanh(2.2 * Math.sin(phase) * Math.exp(-t * 2.6)) + dust[i]! * Math.exp(-t * 14) * 2.2;
  });
}

/** 전원이 꺼지며 내려앉는 소리. */
export function powerDown(): Float32Array {
  let phase = 0;
  return make(1.6, (t) => {
    phase += (TAU * (420 * Math.exp(-t * 2.6) + 28)) / MIX_RATE;
    return (Math.sin(phase) + 0.4 * Math.sin(phase * 2)) * Math.exp(-t * 1.7) * Math.min(1, t / 0.004);
  });
}

export function ping(hz: number, seconds = 0.35): Float32Array {
  return make(seconds, (t) => Math.sin(TAU * hz * t) * Math.exp(-t * 16) * Math.min(1, t / 0.002));
}

/** 숫자가 도는 짧은 딸깍. */
export function tick(): Float32Array {
  return make(0.03, (t) => Math.sin(TAU * 2100 * t) * Math.exp(-t * 220));
}

/** 모터가 빨라졌다 느려지는 소리. */
export function motor(seconds: number): Float32Array {
  const air = lowpass(noise(seconds, 11), () => 1800);
  let phase = 0;
  return make(seconds, (t, i) => {
    const s = Math.min(1, t / 1.1) * Math.min(1, Math.max(0, seconds - t) / 0.8);
    phase += (TAU * (40 + 190 * s)) / MIX_RATE;
    return (Math.sin(phase) + 0.5 * Math.sin(2.01 * phase) + air[i]! * 1.6) * s;
  });
}

const KICK = (() => {
  let phase = 0;
  return make(0.3, (t) => {
    phase += (TAU * (120 * Math.exp(-t * 28) + 46)) / MIX_RATE;
    return Math.tanh(3 * Math.sin(phase) * Math.exp(-t * 11));
  });
})();
const HAT = (() => {
  const n = noise(0.05, 23);
  const low = lowpass(n, () => 6000);
  return make(0.05, (t, i) => (n[i]! - low[i]!) * Math.exp(-t * 90));
})();
export const drums = { kick: KICK, hat: HAT };

const notes = new Map<string, Float32Array>();
function remember(key: string, build: () => Float32Array): Float32Array {
  const found = notes.get(key) ?? build();
  notes.set(key, found);
  return found;
}

/** 짧은 저음과 종소리 같은 반복음. */
export function bass(hz: number): Float32Array {
  return remember(`b${hz}`, () =>
    make(
      0.16,
      (t) => [1, 2, 3, 4, 5, 6].reduce((n, h) => n + Math.sin(TAU * hz * h * t) / h, 0) * Math.exp(-t * 18) * Math.min(1, t / 0.003),
    ),
  );
}
export function bell(hz: number): Float32Array {
  return remember(`l${hz}`, () =>
    make(0.22, (t) => Math.sin(TAU * hz * t + 0.8 * Math.sin(TAU * hz * 2 * t)) * Math.exp(-t * 20) * Math.min(1, t / 0.002)),
  );
}

/** 좌우 소리를 쌓는 판. */
export class Mix {
  readonly left: Float32Array;
  readonly right: Float32Array;

  constructor(readonly seconds: number) {
    const n = Math.round(seconds * MIX_RATE);
    this.left = new Float32Array(n);
    this.right = new Float32Array(n);
  }

  /** `pan` 은 -1(왼쪽)~1(오른쪽). 판을 넘는 앞과 뒤는 버린다. */
  add(at: number, sound: Float32Array, gain: number, pan = 0): void {
    const start = Math.round(at * MIX_RATE);
    const l = gain * Math.sqrt((1 - pan) / 2) * Math.SQRT2;
    const r = gain * Math.sqrt((1 + pan) / 2) * Math.SQRT2;
    for (let i = Math.max(0, -start); i < sound.length && start + i < this.left.length; i++) {
      this.left[start + i]! += sound[i]! * l;
      this.right[start + i]! += sound[i]! * r;
    }
  }
}
