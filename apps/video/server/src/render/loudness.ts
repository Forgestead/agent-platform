import type { Stereo } from './sound.ts';

/** 섞은 소리의 크기(ITU-R BS.1770 의 통합 라우드니스)와 침묵. 표본률은 48kHz(`MIX_RATE`)다. */

type Coefficients = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];
/** BS.1770 이 정한 48kHz 의 두 필터(머리의 울림, 낮은 소리 덜기). */
const SHELF: Coefficients = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const HIGH_PASS: Coefficients = [1, -2, 1, -1.99004745483398, 0.99007225036621];

function filtered(x: Float32Array, [b0, b1, b2, a1, a2]: Coefficients): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i]!;
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** 통합 라우드니스(LUFS). 소리가 없으면 -Infinity. */
export function loudness({ left, right }: Stereo, rate: number): number {
  const channels = [left, right].map((c) => filtered(filtered(c, SHELF), HIGH_PASS));
  const block = Math.round(0.4 * rate);
  const powers: number[] = [];
  for (let from = 0; from + block <= left.length; from += block / 4) {
    let sum = 0;
    for (const c of channels) {
      for (let i = from; i < from + block; i++) {
        sum += c[i]! * c[i]!;
      }
    }
    powers.push(sum / block);
  }
  const lufs = (list: readonly number[]) => -0.691 + 10 * Math.log10(list.reduce((n, p) => n + p, 0) / list.length);
  const heard = powers.filter((p) => lufs([p]) > -70);
  if (heard.length === 0) {
    return -Infinity;
  }
  const gate = lufs(heard) - 10;
  return lufs(heard.filter((p) => lufs([p]) > gate));
}

const WINDOW_SEC = 0.05;
/** 이보다 작으면 들리지 않는다(약 -50dBFS). */
const SILENT_RMS = 0.003;

/** `minSec` 보다 긴 침묵들 [시작, 끝](초). */
export function silences({ left, right }: Stereo, rate: number, minSec: number): [number, number][] {
  const size = Math.round(WINDOW_SEC * rate);
  const out: [number, number][] = [];
  let since: number | null = null;
  for (let from = 0; from <= left.length; from += size) {
    let sum = 0;
    const to = Math.min(left.length, from + size);
    for (let i = from; i < to; i++) {
      sum += (left[i]! * left[i]! + right[i]! * right[i]!) / 2;
    }
    const quiet = to > from && Math.sqrt(sum / (to - from)) < SILENT_RMS;
    if (quiet) {
      since ??= from / rate;
    } else if (since !== null) {
      const end = Math.min(from, left.length) / rate;
      if (end - since >= minSec) {
        out.push([since, end]);
      }
      since = null;
    }
  }
  if (since !== null && left.length / rate - since >= minSec) {
    out.push([since, left.length / rate]);
  }
  return out;
}
