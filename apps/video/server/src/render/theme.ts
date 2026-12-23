import type { TextStyle, Tone } from '../api/visual.ts';

/**
 * 렌더링의 겉모양(색, 글자 크기). 검사(`visual-check.ts`)의 글 넘침 어림과 장면 쪽(`page.ts`)이 같은 값을 쓴다.
 * 바탕은 어두운 남색이고, 색은 어두운 바탕에서 읽히는 밝은 색이다.
 */

export const WIDTH = 1920;
export const HEIGHT = 1080;
/** 1칸의 화소(1920 / 16). */
export const CELL_PX = 120;
export const FPS = 30;

export const BACKGROUND = '#0f172a';
export const PANEL = '#1e293b';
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
