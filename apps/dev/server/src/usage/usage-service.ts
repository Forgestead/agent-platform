import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { KnownPlan, PlanReader } from '@forgestead/agent-core/usage/plan-reader.ts';
import { clampPct, FIVE_HOURS_MS, HOUR_MS, type PlanFetch, planFromSdk } from '@forgestead/agent-core/usage/plan-usage.ts';

import type { UsageSummary } from '../api/usage.ts';
import type { UsageConfig } from '../config/usage.ts';
import type { Settings } from '../setting/settings.ts';
import { tokensOf, type UsageLog } from './usage-log.ts';

export type { PlanLimit, PlanUsage, PlanWindow, TokenTotals, UsageBudget, UsageSummary } from '../api/usage.ts';

/** 한도가 어느 창의 것인지 가릴 때 거부 이벤트를 같은 한도로 볼 시간. 엔진은 거부 이벤트 뒤에 한도를 알린다. */
const REJECTION_MATCH_MS = 60_000;

/** 화면 요약 캐시 시간: 상단 배터리·홈이 화면마다 따로 묻고, 한 번 계산에 7일치 행을 읽는다. */
export const SUMMARY_TTL_MS = 10_000;

const KEY_CAPACITY = 'usage_window_capacity';

const KEY_PLAN_SNAPSHOT = 'usage_plan_snapshot';

export interface UsageServiceDeps {
  readonly config: UsageConfig;
  /** 기록 조회·한도 상태·실행 중 받은 한도 정보. 한도에 걸리면 용량을 배우도록 `onLimit` 에 이 서비스를 건다. */
  readonly log: Pick<UsageLog, 'since' | 'isLimited' | 'limitInfo' | 'plan' | 'planFor' | 'lastRejected' | 'onLimit'>;
  /** 배운 용량(`usage_window_capacity`)과 마지막 구독 사용률(`usage_plan_snapshot`). */
  readonly settings: Pick<Settings, 'get' | 'set'>;
  readonly now?: () => number;
  /** 기본은 전역 `fetch`. */
  readonly fetch?: PlanFetch;
  /** Claude Code 에게 묻는 구독 사용률(구독 API 의 응답과 같은 칸). 모르면 null. 기본 로그인 파일을 쓸 수 없을 때만 부른다. */
  readonly claudeLimits?: () => Promise<unknown>;
  /** 기본 인증 파일을 찾을 사용자 홈. 기본은 OS 의 홈. */
  readonly home?: string;
  /** 리셋 시각 글의 시간대. 기본은 이 PC 의 시간대. */
  readonly timeZone?: string;
  /** 구독 API 한 번의 상한. */
  readonly timeoutMs?: number;
}

/**
 * 토큰 사용량 화면(`GET /api/usage`): 기록(`UsageLog`)의 5시간·24시간·7일 합계와 배터리 게이지.
 *
 * 배터리는 **구독 사용률(실제값)** 을 먼저 쓴다. 구독 사용률은 core `PlanReader` 가
 * 읽는다. 안 되면 실행 중 받은 SDK 의 한도 이벤트(사용률이 실려 있을 때만), 그것도 없으면 토큰 합계 ÷ 용량
 * 추정치다(실제와 크게 다를 수 있어 화면이 「추정」으로 보인다).
 *
 * 한도 상태(`limit`, 새 실행을 미룰지)는 바꾸지 않는다 — 실행이 받은 한도 신호(`UsageLog`)만 본다. Java 는 구독 사용률 100% 도
 * 한도로 보지만, 추가 사용량으로 계속 쓰는 중에도 100% 가 되므로 따르지 않았다.
 */
export class UsageService {
  readonly #config: UsageConfig;
  readonly #log: UsageServiceDeps['log'];
  readonly #settings: UsageServiceDeps['settings'];
  readonly #now: () => number;
  readonly #timeZone: string;
  readonly #reader: PlanReader;
  readonly #known: KnownPlan;
  #summary: { readonly at: number; readonly value: UsageSummary } | null = null;
  #summaryInflight: Promise<UsageSummary> | null = null;

  constructor(deps: UsageServiceDeps) {
    this.#config = deps.config;
    this.#log = deps.log;
    this.#settings = deps.settings;
    this.#now = deps.now ?? Date.now;
    this.#timeZone = deps.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.#reader = new PlanReader({
      enabled: deps.config.planApi,
      credentialsFile: deps.config.credentialsFile,
      snapshot: {
        load: () => this.#settings.get(KEY_PLAN_SNAPSHOT),
        save: (value) => this.#settings.set(KEY_PLAN_SNAPSHOT, value),
      },
      now: this.#now,
      timeZone: this.#timeZone,
      ...(deps.claudeLimits === undefined ? {} : { claudeLimits: deps.claudeLimits }),
      ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
      ...(deps.home === undefined ? {} : { home: deps.home }),
      ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
    });
    this.#known = new KnownPlan(() => this.planUsage(), this.#now);
    deps.log.onLimit(() => {
      this.#summary = null; // 한도 표시가 다음 조회에 바로 보이게(용량을 배우든 말든)
      this.#learnCapacity();
    });
  }

  /** 화면 요약(10초 캐시). 겹친 요청은 계산 하나를 함께 기다린다. */
  async summary(): Promise<UsageSummary> {
    const cached = this.#summary;
    if (cached !== null && this.#now() - cached.at < SUMMARY_TTL_MS) {
      return cached.value;
    }
    this.#summaryInflight ??= this.#buildSummary()
      .then((value) => {
        this.#summary = { at: this.#now(), value };
        return value;
      })
      .finally(() => {
        this.#summaryInflight = null;
      });
    return this.#summaryInflight;
  }

  /**
   * 지금 쓸 구독 사용률. 구독 API 의 새 값 → (API 의 앞 값과 SDK 값 중 나중 것) 순. 없으면 null(→ 추정치).
   * 5시간 창이 이미 리셋된 옛 값은 쓰지 않는다(리셋 뒤에도 「거의 다 씀」으로 보이지 않게).
   */
  async planUsage(): Promise<PlanUsage | null> {
    const api = await this.#reader.read();
    if (api !== null && api.stale !== true) {
      return api;
    }
    const sdk = planFromSdk(this.#log.planFor('five_hour'), this.#now(), this.#timeZone);
    if (api === null || sdk === null) {
      return api ?? sdk;
    }
    return Date.parse(sdk.fetchedAt) > Date.parse(api.fetchedAt) ? sdk : api;
  }

  /** 마지막에 알던 구독 사용률(기다리지 않는다). 통합 틀이 몇 초마다 묻는 상태에 쓴다. */
  knownPlan(): PlanUsage | null {
    return this.#known.get();
  }

  /** 구독 API 를 마지막으로 부른 결과가 실패였으면 그 까닭(경로·토큰 없음). */
  planError(): string | null {
    return this.#reader.error();
  }

  /** 5시간 창 용량(토큰): 배운 값이 있으면 그것, 없으면 설정 예산. */
  capacity(): number {
    const value = this.#settings.get(KEY_CAPACITY)?.trim() ?? '';
    if (/^\+?\d{1,15}$/.test(value) && Number(value) > 0) {
      return Number(value);
    }
    return this.#config.windowBudgetTokens;
  }

  capacityLearned(): boolean {
    const value = this.#settings.get(KEY_CAPACITY);
    return value !== null && value.trim() !== '';
  }

  /** 최근 5시간 사용량(입력+출력, 캐시 포함). */
  usedLast5h(): number {
    let sum = 0;
    for (const row of this.#log.since(new Date(this.#now() - FIVE_HOURS_MS))) {
      const t = tokensOf(row);
      sum += t.in + t.out;
    }
    return sum;
  }

  // ── 용량 학습·요약 ─────────────────────────────

  /**
   * 한도에 걸린 순간의 5시간 사용량을 용량으로 배운다(0 이면 기록이 없는 것이라 건너뛴다). 걸린 것이 5시간 창이 아닌 한도(7일·Opus
   * 주간)이면 배우지 않는다 — 그 시점의 5시간 합계로 5시간 용량을 줄여 버린다(Java 도 가리지 않았다). 어느 창인지 모르면(안내 글·
   * `rate_limit` 오류만 왔다) Java 처럼 배운다.
   */
  #learnCapacity(): void {
    const rejected = this.#log.lastRejected();
    if (
      rejected !== null &&
      this.#now() - rejected.at.getTime() < REJECTION_MATCH_MS &&
      rejected.type !== '' &&
      rejected.type !== 'five_hour'
    ) {
      log.info(`5시간 창이 아닌 한도(${rejected.type})라 용량을 배우지 않습니다.`);
      return;
    }
    const used = this.usedLast5h();
    if (used <= 0) {
      return;
    }
    try {
      this.#settings.set(KEY_CAPACITY, String(used));
      log.info(`사용량 한도 용량을 배웠습니다: 5시간 ${used} 토큰`);
    } catch {
      // 저장하지 못하면 설정 예산을 계속 쓴다
    }
  }

  async #buildSummary(): Promise<UsageSummary> {
    const plan = await this.planUsage();
    const now = this.#now();
    const rows = this.#log.since(new Date(now - 7 * 24 * HOUR_MS));
    const t5 = now - FIVE_HOURS_MS;
    const t24 = now - 24 * HOUR_MS;
    const nowSec = Math.floor(now / 1000);
    const w5 = totals();
    const w24 = totals();
    const w7 = totals();
    const byModel = new Map<string, Totals>();
    const bySource = new Map<string, Totals>();
    const hourly = new Array<number>(24).fill(0);
    let limitHits24h = 0;
    for (const row of rows) {
      const t = tokensOf(row);
      const at = row.at.getTime();
      add(w7, t.in, t.out);
      if (at < t24) {
        continue;
      }
      add(w24, t.in, t.out);
      add(entry(byModel, row.model ?? 'default'), t.in, t.out);
      add(entry(bySource, row.source), t.in, t.out);
      const hoursAgo = Math.trunc((nowSec - Math.floor(at / 1000)) / 3600);
      const slot = 23 - Math.min(23, Math.max(0, hoursAgo));
      hourly[slot] = (hourly[slot] ?? 0) + t.in + t.out;
      if (row.limitHit) {
        limitHits24h++;
      }
      if (at >= t5) {
        add(w5, t.in, t.out);
      }
    }

    const capacity = this.capacity();
    const used = w5.in + w5.out;
    const percent = plan?.fiveHour.percent;
    const fromPlan = typeof percent === 'number' && Number.isFinite(percent);
    const usedPct = fromPlan
      ? clampPct(Math.round(percent))
      : this.#log.isLimited()
        ? 100
        : clampPct(Math.round((used * 100) / Math.max(1, capacity)));
    return {
      windows: { '5h': w5, '24h': w24, '7d': w7 },
      byModel24h: [...byModel]
        .sort((a, b) => b[1].in + b[1].out - (a[1].in + a[1].out))
        .map(([model, v]) => ({ model, calls: v.calls, in: v.in, out: v.out })),
      bySource24h: [...bySource].map(([source, v]) => ({ source, calls: v.calls, in: v.in, out: v.out })),
      hourly24h: hourly,
      limitHits24h,
      limit: this.#log.limitInfo(),
      budget: {
        source: fromPlan ? 'plan' : 'estimate',
        capacity,
        used,
        usedPct,
        remainingPct: 100 - usedPct,
        learned: this.capacityLearned(),
      },
      plan,
      planError: plan === null ? this.#reader.error() : null,
    };
  }
}

interface Totals {
  calls: number;
  in: number;
  out: number;
}

const totals = (): Totals => ({ calls: 0, in: 0, out: 0 });

function add(acc: Totals, input: number, output: number): void {
  acc.calls++;
  acc.in += input;
  acc.out += output;
}

function entry(map: Map<string, Totals>, key: string): Totals {
  let t = map.get(key);
  if (t === undefined) {
    t = totals();
    map.set(key, t);
  }
  return t;
}
