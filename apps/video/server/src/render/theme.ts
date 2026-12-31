import { FIRST_LOOK, type LookName } from '../api/looks.ts';
import type { TextStyle, Tone } from '../api/visual.ts';

/**
 * 렌더링의 겉모양(색, 글자 크기). 검사(`visual-check.ts`)의 글 넘침 어림과 장면 쪽(`page.ts`)이 같은 값을 쓴다.
 * 바탕은 어두운 남색이고, 색은 어두운 바탕에서 읽히는 밝은 색이다.
 */

export const WIDTH = 1920;
export const HEIGHT = 1080;
/** 화면의 크기. 쇼츠는 세로다. */
export const frameOf = (tall = false) => (tall ? { width: HEIGHT, height: WIDTH } : { width: WIDTH, height: HEIGHT });
/** 1칸의 화소(1920 / 16). */
export const CELL_PX = 120;
export const FPS = 30;

/** 바탕과 판, 색은 시리즈마다 다르다(`PALETTES`). 쪽에는 CSS 변수로 싣는다. */
export const BACKGROUND = 'var(--bg)';
export const PANEL = 'var(--panel)';
export const toneVar = (tone: Tone) => `var(--c-${tone})`;
export const INK = '#e2e8f0';
export const INK_DIM = '#94a3b8';

export const TONE_COLORS: Readonly<Record<Tone, string>> = {
  blue: '#60a5fa',
  green: '#4ade80',
  orange: '#fb923c',
  red: '#f87171',
  purple: '#c084fc',
  teal: '#2dd4bf',
  gray: '#94a3b8',
};

/**
 * 시리즈의 색. 색 이름의 뜻(빨강은 위험, 초록은 정상)은 지키고 결만 바꾼다. `sky` 는 3D 의 하늘과 안개, `grade` 는 3D 화면 전체에
 * 얹는 위아래 빛이다. null 이면 장면이 가진 색 그대로다.
 */
export interface Palette {
  readonly background: string;
  readonly panel: string;
  readonly tones: Readonly<Record<Tone, string>>;
  readonly sky: string | null;
  /** 3D 바닥 무늬의 선과 점. */
  readonly ground: readonly [string, string];
  readonly grade: readonly [string, string] | null;
}

const PALETTES: Readonly<Record<LookName, Palette>> = {
  ocean: { background: '#0f172a', panel: '#1e293b', tones: TONE_COLORS, sky: null, ground: ['#12305c', '#2a62b8'], grade: null },
  neon: {
    background: '#1b0b2e',
    panel: '#2f1650',
    tones: { blue: '#818cf8', green: '#4ade80', orange: '#ff9f43', red: '#ff5c8a', purple: '#e879f9', teal: '#22d3ee', gray: '#a89ec4' },
    sky: '#12051f',
    ground: ['#42186e', '#8b35d6'],
    grade: ['#c026d3', '#1d4ed8'],
  },
  ember: {
    background: '#2a0f12',
    panel: '#451c20',
    tones: { blue: '#4f9df0', green: '#a3e635', orange: '#fdba4d', red: '#fb5e6d', purple: '#f0abfc', teal: '#5eead4', gray: '#c4a9a4' },
    sky: '#1c0708',
    ground: ['#5c1f1a', '#c2542d'],
    grade: ['#f97316', '#9f1239'],
  },
  forest: {
    background: '#071f18',
    panel: '#123a2e',
    tones: { blue: '#67b7f7', green: '#34d399', orange: '#fcb045', red: '#f87171', purple: '#c4b5fd', teal: '#5ef0c8', gray: '#9db8ab' },
    sky: '#03130d',
    ground: ['#0d4a37', '#1f9a70'],
    grade: ['#10b981', '#065f46'],
  },
  gold: {
    background: '#17130a',
    panel: '#2e2614',
    tones: { blue: '#5f97e6', green: '#86d993', orange: '#facc15', red: '#f27059', purple: '#d8b4fe', teal: '#8be0d0', gray: '#bdb199' },
    sky: '#0d0a04',
    ground: ['#4a3a10', '#a8842a'],
    grade: ['#eab308', '#713f12'],
  },
};

export function paletteOf(look: LookName | null | undefined): Palette {
  return PALETTES[look ?? FIRST_LOOK];
}

/** 글 꾸밈별 글자 크기(칸). 본문 0.36칸 = 43px. */
export const FONT_CELLS: Readonly<Record<TextStyle, number>> = {
  title: 0.75,
  heading: 0.5,
  body: 0.36,
  caption: 0.28,
  note: 0.26,
};

export const LINE_HEIGHT = 1.4;
/** 목록 항목, 상자 이름, 표, 격자의 글자 크기(칸). */
export const ITEM_FONT_CELLS = 0.34;
export const CODE_FONT_CELLS = 0.24;

/**
 * 글 한 줄의 너비 어림(글자 크기 배수). 한글, 한자, 전각은 1, 그 밖은 0.56. 장면 쪽은 넘치면 글자를 줄이므로
 * 검사는 크게 넘칠 때만 거절하는 데 쓴다.
 */
export function textWidthEm(s: string): number {
  let w = 0;
  for (const ch of s.replace(/\*\*|`/g, '')) {
    w += /[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(ch) ? 1 : 0.56;
  }
  return w;
}

/** 너비 `widthCells` 칸에 글자 크기 `fontCells` 로 쓸 때 필요한 높이(칸). 줄바꿈(\n)을 따른다. */
export function textHeightCells(s: string, widthCells: number, fontCells: number): number {
  const perLine = Math.max(1, widthCells / fontCells);
  const lines = s.split('\n').reduce((n, part) => n + Math.max(1, Math.ceil(textWidthEm(part) / perLine)), 0);
  return lines * fontCells * LINE_HEIGHT;
}
