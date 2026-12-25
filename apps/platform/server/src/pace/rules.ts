import type { PaceHold } from '@forgestead/agent-core/api/auto.ts';
import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import type { PaceHolds } from '@forgestead/agent-core/auto/pace.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Status, Usage } from '@forgestead/contract/status.ts';

import type { PaceRules } from '../api/pace.ts';

const IDS = PLATFORMS.map((p) => p.id);

/** 화면이 보낸 규칙. 받을 수 없으면 {@link InputError}. */
export function parseRules(raw: unknown): PaceRules {
  const { paused, fiveHour, daily, order } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  if (typeof paused !== 'boolean') {
    throw new InputError('paused는 true 또는 false여야 합니다.');
  }
  return { paused, fiveHour: percent(fiveHour), daily: percent(daily), order: orderOf(order) };
}

function percent(v: unknown): number | null {
  if (v === null) {
    return null;
  }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 100) {
    throw new InputError('사용량은 1에서 100 사이의 정수로 입력하세요.');
  }
  return v;
}

function orderOf(v: unknown): PlatformId[] | null {
  if (v === null) {
    return null;
  }
  const ids = Array.isArray(v) ? IDS.filter((id) => v.includes(id)) : [];
  if (ids.length !== IDS.length || (v as unknown[]).length !== IDS.length) {
    throw new InputError('순서에는 모든 플랫폼을 한 번씩 적어야 합니다.');
  }
  return v as PlatformId[];
}

/** 오늘 쓴 양을 재는 기록. `last` 는 마지막으로 본 7일 창의 비율이다. */
export interface DayUsage {
  /** 이 PC 의 날짜(`2026-12-25`) */
  readonly day: string;
  readonly used: number;
  readonly last: number;
}

export function dayKey(now: number): string {
  const d = new Date(now);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

/**
 * 7일 창의 새 비율로 오늘 쓴 양을 잇는다. 비율이 줄었으면 창이 초기화된 것이라 새 비율만큼 쓴 것으로 본다.
 * 그날 처음 본 값은 어제까지 쓴 것이라 기준으로만 삼는다.
 */
export function noteDay(before: DayUsage | null, percentNow: number, now: number): DayUsage {
  const day = dayKey(now);
  if (before?.day !== day) {
    return { day, used: 0, last: percentNow };
  }
  const more = percentNow >= before.last ? percentNow - before.last : percentNow;
  return { day, used: before.used + more, last: percentNow };
}

/** Claude 를 쓰는 작업이 있는가. 실험 실행이나 영상 생성만 도는 동안에는 다음 순서가 기다리지 않는다. */
export function busy(status: Status): boolean {
  return status.jobs.some((j) => j.claude !== false);
}

export interface PaceInput {
  readonly rules: PaceRules;
  readonly usage: Usage | null;
  /** 오늘 쓴 주간 한도의 비율. 모르면 null */
  readonly today: number | null;
  /** 지금 작업 중인 플랫폼 */
  readonly working: ReadonlySet<PlatformId>;
}

/** 플랫폼마다의 막는 이유. 사용량을 모르면 사용량으로는 막지 않는다. */
export function holdsOf({ rules, usage, today, working }: PaceInput): PaceHolds {
  const all = common(rules, usage, today);
  if (all !== null) {
    return Object.fromEntries(IDS.map((id) => [id, all]));
  }
  const holds: PaceHolds = {};
  let ahead: PlatformId | null = null;
  for (const id of rules.order ?? []) {
    if (ahead !== null) {
      holds[id] = { kind: 'order', text: `순서가 앞선 ${labelOf(ahead)} 플랫폼의 작업이 끝나면 이어 갑니다.` };
    } else if (working.has(id)) {
      ahead = id;
    }
  }
  return holds;
}

function common(rules: PaceRules, usage: Usage | null, today: number | null): PaceHold | null {
  if (rules.paused) {
    return { kind: 'paused', text: 'Forgestead에서 모든 자동 진행을 일시정지했습니다.' };
  }
  const five = usage?.windows.find((w) => w.id === '5h');
  if (rules.fiveHour !== null && five !== undefined && five.percent >= rules.fiveHour) {
    return { kind: 'usage', text: `5시간 사용량이 정해 둔 ${rules.fiveHour}%에 도달했습니다. 초기화되면 이어 갑니다.` };
  }
  if (rules.daily !== null && today !== null && today >= rules.daily) {
    return { kind: 'usage', text: `오늘 쓰기로 한 사용량(주간 한도의 ${rules.daily}%)에 도달했습니다. 내일 이어 갑니다.` };
  }
  return null;
}

const labelOf = (id: PlatformId): string => PLATFORMS.find((p) => p.id === id)!.label;
