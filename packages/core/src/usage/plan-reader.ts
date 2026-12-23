import { homedir } from 'node:os';
import { join } from 'node:path';

import type { PlanUsage, PlanWindow } from '../api/usage.ts';
import { log } from '../log.ts';
import {
  ClaudeLimitsError,
  CredentialsError,
  DEFAULT_CREDENTIALS_LABEL,
  isRecord,
  num,
  PLAN_TIMEOUT_MS,
  PLAN_TTL_MS,
  planErrorText,
  type PlanFetch,
  planFromApi,
  readAccessToken,
  records,
  requestPlan,
  resetText,
  retryDelayMs,
  text,
  windowPassed,
} from './plan-usage.ts';

const CUSTOM_CREDENTIALS_LABEL = '인증 파일(USAGE_CREDENTIALS_FILE)';

/** {@link KnownPlan} 이 구독 사용률을 다시 읽는 간격 */
const KNOWN_TTL_MS = 600_000;

export interface PlanReaderDeps {
  /** false 면 아무것도 읽지 않는다. 기본 true. */
  readonly enabled?: boolean;
  /** Claude Code 가 로그인 때 저장한 OAuth 인증 파일. 없으면 `~/.claude/.credentials.json`. */
  readonly credentialsFile?: string | null;
  /** Claude Code 에게 묻는 구독 사용률(`claude/plan-limits.ts`). 모르면 null. 기본 로그인 파일을 쓸 수 없을 때만 부른다. */
  readonly claudeLimits?: () => Promise<unknown>;
  /** 마지막 값을 재시작 뒤까지 둘 자리. 없으면 메모리에만 둔다. */
  readonly snapshot?: { load(): string | null; save(value: string): void };
  readonly now?: () => number;
  /** 기본은 전역 `fetch`. */
  readonly fetch?: PlanFetch;
  /** 기본 인증 파일을 찾을 사용자 홈. 기본은 OS 의 홈. */
  readonly home?: string;
  /** 리셋 시각 글의 시간대. 기본은 이 PC 의 시간대. */
  readonly timeZone?: string;
  /** 구독 API 한 번의 상한. */
  readonly timeoutMs?: number;
}

/**
 * Claude 구독 사용률(실제값) 읽기. Claude Code 가 로그인 때 저장한 OAuth 토큰(`~/.claude/.credentials.json`, Claude Code 가
 * 스스로 갱신한다)으로 `/usage` 와 같은 API 를 부른다(3분 캐시, 실패하면 1~5분 쉬고 다시). 로그인 파일이 없으면(macOS 는
 * 키체인에 둔다) Claude Code 를 띄워 같은 값을 묻는다(토큰을 쓰지 않는다).
 * **토큰은 메모리에서만 쓰고 로그·응답·오류 글에 싣지 않는다.**
 */
export class PlanReader {
  readonly #enabled: boolean;
  readonly #now: () => number;
  readonly #fetch: PlanFetch;
  readonly #claudeLimits: (() => Promise<unknown>) | null;
  readonly #snapshot: PlanReaderDeps['snapshot'];
  readonly #timeZone: string;
  readonly #timeoutMs: number;
  readonly #credentials: string;
  readonly #label: string;

  /** 마지막에 받은 값(또는 재시작 전에 받아 둔 값). */
  #cache: PlanUsage | null = null;
  #fetchedAt = 0;
  /** 조회 실패 뒤 다시 부를 시각. 앞 값이 없어도 실패를 매번 되풀이하지 않게(429 실측). */
  #retryAt = 0;
  #error: string | null = null;
  #inflight: Promise<PlanUsage | null> | null = null;

  constructor(deps: PlanReaderDeps = {}) {
    const file = deps.credentialsFile ?? null;
    this.#enabled = deps.enabled ?? true;
    this.#now = deps.now ?? Date.now;
    this.#fetch = deps.fetch ?? ((url, init) => fetch(url, init));
    this.#claudeLimits = file === null ? (deps.claudeLimits ?? null) : null;
    this.#snapshot = deps.snapshot;
    this.#timeZone = deps.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.#timeoutMs = deps.timeoutMs ?? PLAN_TIMEOUT_MS;
    this.#credentials = file ?? join(deps.home ?? homedir(), '.claude', '.credentials.json');
    this.#label = file === null ? DEFAULT_CREDENTIALS_LABEL : CUSTOM_CREDENTIALS_LABEL;
  }

  /** 지금 값. 새로 읽지 못하면 앞 값을 `stale` 로, 그것도 없으면 null. 던지지 않는다. */
  async read(): Promise<PlanUsage | null> {
    if (!this.#enabled) {
      return null;
    }
    const now = this.#now();
    // 받은 지 3분 안이면 다시 부르지 않는다 — 받은 값을 창이 지나 버렸어도(앞 값이 비어도) 같다
    if ((this.#fetchedAt > 0 && now - this.#fetchedAt < PLAN_TTL_MS) || now < this.#retryAt) {
      return this.#fresh();
    }
    this.#inflight ??= this.#refresh().finally(() => {
      this.#inflight = null;
    });
    return this.#inflight;
  }

  /** 마지막으로 읽은 결과가 실패였으면 그 까닭(경로·토큰 없음). */
  error(): string | null {
    return this.#error;
  }

  async #refresh(): Promise<PlanUsage | null> {
    try {
      const plan = planFromApi(await this.#readLimits(), new Date(this.#now()), this.#timeZone);
      this.#cache = plan;
      this.#fetchedAt = this.#now();
      if (this.#error !== null) {
        log.info('구독 사용률을 다시 읽었습니다.');
      }
      this.#error = null;
      this.#saveSnapshot(plan);
      return plan;
    } catch (e) {
      const text = planErrorText(e);
      this.#retryAt = this.#now() + retryDelayMs(e);
      // 앞 값이 있으면 「이전 값」으로, 없으면 재시작 전에 받아 둔 값(창이 아직 안 바뀌었으면)
      this.#cache = this.#cache === null ? this.#loadSnapshot() : { ...this.#cache, stale: true };
      const shown = this.#fresh();
      if (text !== this.#error) {
        // 같은 실패를 되풀이해 남기지 않는다. 글에는 경로·토큰이 없다
        log.info(`구독 사용률을 불러오지 못했습니다(${shown === null ? '추정치로 표시' : '앞 값으로 표시'}): ${text}`);
      }
      this.#error = text;
      return shown;
    }
  }

  /** 로그인 파일의 토큰으로 구독 API 를 부른다. 파일을 쓸 수 없으면(macOS 는 키체인에 둔다) Claude Code 에게 묻는다. */
  async #readLimits(): Promise<unknown> {
    let token: string;
    try {
      token = await readAccessToken(this.#credentials, this.#label);
    } catch (e) {
      if (this.#claudeLimits === null || !(e instanceof CredentialsError)) {
        throw e;
      }
      return this.#askClaude(this.#claudeLimits, e.message);
    }
    return requestPlan(this.#fetch, token, this.#timeoutMs);
  }

  async #askClaude(ask: () => Promise<unknown>, why: string): Promise<unknown> {
    let limits: unknown = null;
    try {
      limits = await ask();
    } catch {
      // 원래 오류의 글에는 경로가 들 수 있어 싣지 않는다
    }
    // 창이 하나도 없으면 0% 가 아니라 모르는 것이다
    if (!isRecord(limits) || !(isRecord(limits.five_hour) || isRecord(limits.seven_day))) {
      throw new ClaudeLimitsError(`${why}, Claude Code도 구독 사용률을 알려 주지 않음`);
    }
    return limits;
  }

  /** 앞 값이 5시간 창 리셋을 넘겼으면 버린다. */
  #fresh(): PlanUsage | null {
    const plan = this.#cache;
    if (plan === null) {
      return null;
    }
    if (windowPassed(plan, this.#now())) {
      this.#cache = null;
      return null;
    }
    return plan;
  }

  #saveSnapshot(plan: PlanUsage): void {
    try {
      this.#snapshot?.save(JSON.stringify(plan));
    } catch {
      // 저장하지 못해도 화면 값은 그대로 쓴다
    }
  }

  /** 재시작 전에 받아 둔 값. 「이전 값」으로 표시한다. */
  #loadSnapshot(): PlanUsage | null {
    try {
      const raw: unknown = JSON.parse(this.#snapshot?.load() ?? '');
      // 받은 시각을 읽을 수 없는 값은 쓰지 않는다 — 리셋 시각도 없으면 영영 버려지지 않고 새 SDK 값과 비교도 안 된다
      const fetchedAt = isRecord(raw) ? text(raw.fetchedAt) : null;
      if (!isRecord(raw) || !isRecord(raw.fiveHour) || fetchedAt === null || Number.isNaN(Date.parse(fetchedAt))) {
        return null;
      }
      const window = (w: Record<string, unknown>): PlanWindow => {
        const resetsAt = text(w.resetsAt);
        return { percent: num(w.percent) ?? 0, resetsAt, resetsAtText: resetText(resetsAt, this.#timeZone) };
      };
      return {
        fiveHour: window(raw.fiveHour),
        sevenDay: isRecord(raw.sevenDay) ? window(raw.sevenDay) : null,
        limits: records(raw.limits).map((l) => ({
          kind: text(l.kind) ?? '',
          percent: num(l.percent) ?? 0,
          severity: text(l.severity) ?? '',
          resetsAt: text(l.resetsAt),
          active: l.active === true,
        })),
        fetchedAt,
        source: 'api',
        stale: true,
      };
    } catch {
      return null;
    }
  }
}

/**
 * 마지막에 알던 구독 사용률. 통합 틀과 상단바가 자주 묻는 상태에 쓴다. 기다리지 않고 주고, 새 값은 뒤에서 읽어 둔다.
 * 화면을 보지 않을 때도 묻기 때문에 값이 있으면 `KNOWN_TTL_MS` 에 한 번만 다시 읽는다.
 */
export class KnownPlan {
  readonly #read: () => Promise<PlanUsage | null>;
  readonly #now: () => number;
  #plan: PlanUsage | null = null;
  #askedAt = 0;

  constructor(read: () => Promise<PlanUsage | null>, now: () => number = Date.now) {
    this.#read = read;
    this.#now = now;
  }

  get(): PlanUsage | null {
    const now = this.#now();
    if (this.#plan === null || windowPassed(this.#plan, now) || now - this.#askedAt >= KNOWN_TTL_MS) {
      this.#askedAt = now;
      void this.#read().then(
        (plan) => (this.#plan = plan),
        () => undefined,
      );
    }
    return this.#plan !== null && !windowPassed(this.#plan, now) ? this.#plan : null;
  }
}
