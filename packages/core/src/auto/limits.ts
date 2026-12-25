/** 플랫폼 하나의 자동 진행 한도(도는 시간대, 하루 횟수). 값의 저장과 횟수 세기는 플랫폼이 맡는다. */
import type { AutoLimits, AutoLimitsView } from '../api/auto.ts';
import { InputError } from '../platform/input-error.ts';
import { dayStart, hoursText, inHours, validHours } from './rules.ts';

export const NO_LIMITS: AutoLimits = { hours: null, daily: null };
export const MAX_DAILY = 100;

export interface AutoLimitDeps {
  /** 저장한 글. 없으면 null */
  readonly read: () => string | null;
  readonly write: (value: string) => void;
  /** 그 시각부터 시작한 횟수 */
  readonly startedSince: (at: Date) => number;
  /** 세는 말(`개`, `편`) */
  readonly unit: string;
  readonly now?: () => Date;
}

export class AutoLimit {
  readonly #d: AutoLimitDeps;
  readonly #now: () => Date;

  constructor(deps: AutoLimitDeps) {
    this.#d = deps;
    this.#now = deps.now ?? (() => new Date());
  }

  /** 읽지 못하는 값은 제한 없음으로 본다. */
  limits(): AutoLimits {
    const text = this.#d.read();
    if (text === null) {
      return NO_LIMITS;
    }
    try {
      return parseLimits(JSON.parse(text)) ?? NO_LIMITS;
    } catch {
      return NO_LIMITS;
    }
  }

  /** 화면이 보낸 값을 저장한다. 받을 수 없으면 {@link InputError}. */
  save(body: unknown): AutoLimitsView {
    const limits = parseLimits(body);
    if (limits === null) {
      throw new InputError(`시간대는 0~23시, 하루 한도는 1~${MAX_DAILY} 사이여야 합니다.`);
    }
    this.#d.write(JSON.stringify(limits));
    return this.view();
  }

  view(): AutoLimitsView {
    return { ...this.limits(), today: this.#today(), hold: this.hold() };
  }

  hold(): string | null {
    return this.hoursHold() ?? this.dailyHold();
  }

  /** 시간대 밖이라 쉬는 이유 */
  hoursHold(): string | null {
    const { hours } = this.limits();
    return hours === null || inHours(hours, this.#now()) ? null : `정해 둔 시간대(${hoursText(hours)})에 이어 갑니다.`;
  }

  /** 하루 한도를 채워 쉬는 이유 */
  dailyHold(): string | null {
    const { daily } = this.limits();
    return daily === null || this.#today() < daily ? null : `오늘 한도(${daily}${this.#d.unit})를 모두 채웠습니다. 내일 이어 갑니다.`;
  }

  #today(): number {
    return this.#d.startedSince(dayStart(this.#now()));
  }
}

/** 모양과 범위가 맞는 한도. 아니면 null. */
export function parseLimits(raw: unknown): AutoLimits | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const { hours = null, daily = null } = raw as { readonly hours?: unknown; readonly daily?: unknown };
  if (daily !== null && !(typeof daily === 'number' && Number.isInteger(daily) && daily >= 1 && daily <= MAX_DAILY)) {
    return null;
  }
  if (hours === null) {
    return { hours, daily };
  }
  const { from, to } = hours as { readonly from?: unknown; readonly to?: unknown };
  return typeof from === 'number' && typeof to === 'number' && validHours({ from, to }) ? { hours: { from, to }, daily } : null;
}
