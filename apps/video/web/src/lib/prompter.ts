import { countChars } from '@api/reading.ts';

/**
 * 프롬프터(낭독 보기)의 계산. 화면은 구성마다 내레이션을 크게 보이고, 읽는 속도에 맞춰 위로 흘린다.
 *
 * - 구성 하나를 읽는 시간 = 공백 뺀 글자 수 / (초당 글자 x 배속). 대본의 읽는 시간과 같은 셈이다.
 * - 흐른 시간으로 지금 구성과 그 안의 비율을 구하고(`prompterAt`), 사람이 손으로 옮긴 자리에서 거꾸로 흐른 시간을
 *   구한다(`elapsedAt`). 글이 없는 구성은 0초라 건너뛴다.
 */
export const SPEED_MIN = 0.5;
export const SPEED_MAX = 2;
export const SPEED_STEP = 0.1;
export const FONT_MIN = 24;
export const FONT_MAX = 72;
export const FONT_STEP = 4;

export interface PrompterPrefs {
  /** 배속(1 = 대본의 초당 글자). */
  readonly speed: number;
  /** 글자 크기(px). */
  readonly font: number;
  /** 좌우 뒤집기(반사판 프롬프터). */
  readonly mirror: boolean;
}

export const DEFAULT_PREFS: PrompterPrefs = { speed: 1, font: 40, mirror: false };

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 저장해 둔 값(JSON)을 읽는다. 깨졌거나 범위를 벗어나면 기본값이나 끝값으로. */
export function parsePrefs(raw: string | null): PrompterPrefs {
  let v: Partial<Record<keyof PrompterPrefs, unknown>> = {};
  try {
    v = raw === null ? {} : (JSON.parse(raw) as typeof v);
  } catch {
    v = {};
  }
  const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  return {
    speed: roundSpeed(clamp(num(v.speed, DEFAULT_PREFS.speed), SPEED_MIN, SPEED_MAX)),
    font: clamp(Math.round(num(v.font, DEFAULT_PREFS.font)), FONT_MIN, FONT_MAX),
    mirror: v.mirror === true,
  };
}

/** 배속을 한 칸 올리거나 내린다(0.1 단위, 끝에서 멈춘다). */
export function stepSpeed(speed: number, dir: 1 | -1): number {
  return roundSpeed(clamp(speed + dir * SPEED_STEP, SPEED_MIN, SPEED_MAX));
}

export function stepFont(font: number, dir: 1 | -1): number {
  return clamp(font + dir * FONT_STEP, FONT_MIN, FONT_MAX);
}

function roundSpeed(n: number): number {
  return Math.round(n * 10) / 10;
}

/** 구성마다 읽는 초(배속 반영, 0.1초 반올림 없이). */
export function sectionDurations(narrations: readonly string[], charsPerSec: number, speed: number): number[] {
  const rate = charsPerSec * speed;
  return narrations.map((n) => (rate > 0 ? countChars(n) / rate : 0));
}

export interface PrompterPoint {
  /** 지금 읽는 구성(끝났으면 마지막 구성). */
  readonly index: number;
  /** 그 구성 안에서 읽은 비율(0~1). */
  readonly fraction: number;
  /** 다 읽었다. */
  readonly done: boolean;
}

export function prompterAt(durations: readonly number[], elapsed: number): PrompterPoint {
  let t = Math.max(0, elapsed);
  for (let i = 0; i < durations.length; i++) {
    const d = durations[i]!;
    if (d > 0 && t < d) {
      return { index: i, fraction: t / d, done: false };
    }
    t -= d;
  }
  return { index: Math.max(0, durations.length - 1), fraction: 1, done: true };
}

/** 구성 `index` 의 비율 `fraction` 자리까지 흐른 시간. */
export function elapsedAt(durations: readonly number[], index: number, fraction: number): number {
  let t = 0;
  for (let i = 0; i < Math.min(index, durations.length); i++) {
    t += durations[i]!;
  }
  return t + (durations[index] ?? 0) * clamp(fraction, 0, 1);
}
