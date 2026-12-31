import type { Expr } from './expr.ts';

/**
 * 서버(`src/render/world-data.ts`)가 쪽에 싣는 3D 장면의 값. 시각은 모두 그 쪽의 초다.
 * 이 폴더는 브라우저에서만 돈다. 서버 코드는 타입만 여기서 가져간다.
 */
export interface StageBeat {
  readonly start: number;
  readonly end: number;
  /** 카메라와 일어나는 일(`off`, `fail:2`). null 이면 앞 박자의 것을 이어 간다. */
  readonly shot: string | null;
  readonly overlay: StageOverlay | null;
}

export type StageOverlay =
  | {
      readonly kind: 'number';
      readonly from: number;
      readonly to: number;
      readonly unit: string;
      readonly caption: string;
      readonly color: string;
    }
  | { readonly kind: 'label'; readonly title: string; readonly sub: string; readonly color: string }
  | { readonly kind: 'punch'; readonly text: string; readonly sub: string; readonly color: string };

export interface StageItem {
  readonly label: string;
  readonly sub: string;
  readonly shape: 'box' | 'disk' | 'chip' | 'server';
  readonly color: string;
  readonly value: number;
  readonly display: string;
  readonly blocks: readonly string[];
}

/** 화면에 그린 글 하나의 자리(화소). `labels` 를 재는 데만 쓴다. */
export interface TextBox {
  readonly text: string;
  /** 3D 위에 얹은 글(큰 숫자, 이름표, 문구). 아니면 장면 속 이름이다. */
  readonly over: boolean;
  /** 한 덩이로 붙어 있는 글(이름과 그 아래 설명)의 번호. */
  readonly group: number | null;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** 카메라 한 자리(`kit.ts` 의 Pose 와 같다). */
export interface ModelPose {
  readonly from: readonly [number, number, number];
  readonly to: readonly [number, number, number];
  readonly fov: number;
  readonly roll: number;
}

/** 샷의 느낌. 소리와 화면의 흔들림을 정한다. */
export type ShotFeel = 'calm' | 'rush' | 'hit' | 'off' | 'fill';

/** AI 가 이 주제에 맞춰 설계한 장면(`custom`). 색은 서버가 풀어서 준다. 식은 `expr.ts` 가 읽는다. */
export interface StageModel {
  readonly floor: 'none' | 'circuit' | 'grid' | 'plain';
  readonly dust: boolean;
  readonly parts: readonly StagePart[];
  readonly lines: readonly StageLine[];
  readonly shots: readonly { readonly name: string; readonly feel: ShotFeel; readonly start: ModelPose; readonly end: ModelPose }[];
}

type Expr3 = readonly [Expr, Expr, Expr];

export interface StagePart {
  readonly shape: 'box' | 'sphere' | 'cylinder' | 'cone' | 'ring' | 'tube' | 'capsule' | 'gem';
  readonly finish: 'metal' | 'matte' | 'glass' | 'glow';
  readonly count: number;
  readonly at: Expr3;
  readonly size: Expr3;
  /** 도(°). */
  readonly turn: Expr3;
  readonly color: string;
  /** `blend`(0~1)만큼 섞을 색. */
  readonly other: string;
  readonly blend: Expr;
  readonly light: Expr;
  readonly show: Expr;
  /** 앞에서부터 하나씩 붙이는 이름. */
  readonly labels: readonly string[];
  /** 부품 한가운데에서 이름까지. */
  readonly labelAt: readonly [number, number, number];
  readonly labelSize: number;
}

export interface StageLine {
  readonly count: number;
  readonly from: Expr3;
  readonly to: Expr3;
  /** 가운데가 위로 휘는 높이. */
  readonly bend: number;
  readonly color: string;
  readonly thick: number;
  readonly light: Expr;
  readonly show: Expr;
  /** 선을 따라 흐르는 빛의 빠르기(초당 길이 비율). 0 이면 흐르지 않고, 음수면 거꾸로 흐른다. */
  readonly flow: number;
}

/** 일이 일어난 뒤 `room` 초 동안 움직임을 `speed` 배로 돌린다. */
export interface StageFit {
  readonly speed: number;
  readonly room: number;
}

/** 일이 일어난 뒤 흐른 초를, 맞춘 움직임의 초로 바꾼다. */
export function fitted(past: number, fit: StageFit | undefined): number {
  return fit === undefined || past <= 0 ? past : past + Math.min(past, fit.room) * (fit.speed - 1);
}

export interface StageScene {
  readonly start: number;
  readonly end: number;
  readonly heading: string | null;
  readonly kind: 'memory' | 'disk' | 'chip' | 'nodes' | 'bars' | 'stream' | 'custom';
  readonly color: string;
  /** 시리즈의 하늘색과 화면 전체에 얹는 위아래 빛. null 이면 장면의 색 그대로. */
  readonly sky: string | null;
  /** 바닥 무늬의 선과 점. */
  readonly ground: readonly [string, string];
  readonly grade: readonly [string, string] | null;
  readonly layout: 'row' | 'ring' | 'stack' | 'grid';
  readonly items: readonly StageItem[];
  readonly links: readonly (readonly [number, number])[];
  readonly beats: readonly StageBeat[];
  /** 샷 이름 -> 짧은 박자에 맞춘 움직임. 여기 없는 샷은 설계한 빠르기 그대로다. */
  readonly fits: Readonly<Record<string, StageFit>>;
  /** `custom` 의 내용. */
  readonly model: StageModel | null;
}

/** 샷이 시작하고 나서 일이 일어나기까지(카메라가 먼저 닿는다). 소리(`src/render/sound.ts`)도 이 값을 쓴다. */
export const EVENT_DELAY: Readonly<Record<string, number>> = { off: 0.25, read: 0.7, fail: 0.5, fill: 0.2, rebuild: 0.3, burst: 0.2 };
/** 화면이 흔들리고 번쩍이는 일. */
export const IMPACTS: ReadonlySet<string> = new Set(['off', 'read', 'fail', 'burst']);

export function parseShot(shot: string): { readonly name: string; readonly target: number | null } {
  const [name, target] = shot.split(':') as [string, string | undefined];
  return { name, target: target === undefined ? null : Number(target) };
}

/** 느낌마다 같은 소리와 시각을 쓰는 붙박이 샷. */
const FEEL_AS: Readonly<Record<ShotFeel, string>> = { calm: 'item', rush: 'dive', hit: 'read', off: 'off', fill: 'fill' };

/** 샷에서 일어나는 일의 종류(`EVENT_DELAY`, `IMPACTS`, 소리가 쓰는 이름). AI 가 설계한 장면은 샷의 느낌이 정한다. */
export function actOf(
  model: { readonly shots: readonly { readonly name: string; readonly feel: ShotFeel }[] } | null | undefined,
  shot: string,
): string {
  const { name } = parseShot(shot);
  if (model == null) {
    return name;
  }
  return FEEL_AS[model.shots.find((s) => s.name === name)?.feel ?? 'calm'];
}
