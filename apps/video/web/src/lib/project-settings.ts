import { TARGET_MAX_SEC, TARGET_MIN_SEC, TARGET_PRESET_MINUTES } from '@api/limits.ts';
import { type Category, CATEGORY_LABELS } from '@api/stage-data.ts';

import { seconds } from './format.ts';

/** 프로젝트 설정(분류, 목표 길이)을 화면에 적는 말과, 목표 길이 입력 칸(프리셋 + 직접 입력)의 계산. */

export const NO_CATEGORY = '분류 없음';
export const AUTO_TARGET = 'Claude 가 정함';

export function categoryLabel(category: Category | null): string {
  return category === null ? NO_CATEGORY : CATEGORY_LABELS[category];
}

/** 칩에 적는 목표 길이(`목표 10분`). */
export function targetLabel(targetSec: number | null): string {
  return targetSec === null ? `길이는 ${AUTO_TARGET}` : `목표 ${seconds(targetSec)}`;
}

/** 목표 길이 칸에서 고른 것: 정하지 않음, 프리셋(분), 직접 입력. */
export type TargetChoice = 'auto' | 'custom' | (typeof TARGET_PRESET_MINUTES)[number];

export function targetChoiceOf(targetSec: number | null): TargetChoice {
  if (targetSec === null) {
    return 'auto';
  }
  return TARGET_PRESET_MINUTES.find((m) => m * 60 === targetSec) ?? 'custom';
}

/** 직접 입력 칸에 보일 분(없으면 빈 글). */
export function targetMinutesText(targetSec: number | null): string {
  return targetSec === null ? '' : String(Math.round((targetSec / 60) * 1000) / 1000);
}

export type TargetResult = { readonly ok: true; readonly targetSec: number | null } | { readonly ok: false; readonly reason: string };

const RANGE = `${TARGET_MIN_SEC / 60}분부터 ${TARGET_MAX_SEC / 60}분까지`;

/** 직접 입력 칸이 받는 꼴: 십진수 분(`7`, `1.5`). `Number()` 가 받는 16진수(`0x10`)와 지수(`1e2`)는 거른다. */
const MINUTES = /^\d+(\.\d+)?$/;

/** 직접 입력한 분을 초로 바꾼다. 범위는 서버와 같은 상수를 쓴다. */
export function parseTargetMinutes(text: string): TargetResult {
  const trimmed = text.trim();
  const minutes = Number(trimmed);
  if (!MINUTES.test(trimmed) || !Number.isFinite(minutes)) {
    return { ok: false, reason: `목표 길이를 분으로 넣으세요(${TARGET_MIN_SEC / 60}~${TARGET_MAX_SEC / 60}).` };
  }
  const sec = Math.round(minutes * 60);
  if (sec < TARGET_MIN_SEC || sec > TARGET_MAX_SEC) {
    return { ok: false, reason: `목표 길이는 ${RANGE}입니다.` };
  }
  if (Math.abs(sec - minutes * 60) > 1e-6) {
    return { ok: false, reason: '목표 길이는 초로 떨어지는 분으로 넣으세요(예: 7, 1.5).' };
  }
  return { ok: true, targetSec: sec };
}

/** 고른 칸과 직접 입력 글에서 서버에 보낼 값을 만든다. */
export function targetOf(choice: TargetChoice, customMinutes: string): TargetResult {
  if (choice === 'auto') {
    return { ok: true, targetSec: null };
  }
  return choice === 'custom' ? parseTargetMinutes(customMinutes) : { ok: true, targetSec: choice * 60 };
}

/**
 * 창이 저장할 목표 길이. 설정 창에서 목표 칸을 건드리지 않았으면 저장된 값을 그대로 쓴다 — 분으로 보이는 칸을 다시
 * 풀면 분으로 떨어지지 않는 값(API 로 넣은 100초 등)에서 이름만 바꿔도 막힌다. 새 프로젝트(`before` 없음)는 칸의 값.
 */
export function targetToSave(input: {
  readonly before: number | null | undefined;
  readonly touched: boolean;
  readonly choice: TargetChoice;
  readonly custom: string;
}): TargetResult {
  if (input.before !== undefined && !input.touched) {
    return { ok: true, targetSec: input.before };
  }
  return targetOf(input.choice, input.custom);
}
