import { readFile } from 'node:fs/promises';

import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';

import type { PlanUsage, PlanWindow } from '../api/usage.ts';

/** 구독 한도(`/usage`) 읽기: 요청 한 번, 오류 글, 응답과 SDK 신호를 화면 모양으로 풀기. */

/** Claude Code 의 `/usage` 명령과 같은 구독 사용률 API. */
export const PLAN_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';

export const PLAN_TTL_MS = 180_000;

/** 구독 API 한 번의 상한. */
export const PLAN_TIMEOUT_MS = 15_000;

/** 조회 실패 뒤 다시 부르기까지: 429(과다 호출)는 5분, 그 밖은 1분. */
const RETRY_429_MS = 300_000;

const RETRY_MS = 60_000;

/** Claude Code 에게 물어도 모를 때 다시 묻기까지. 물을 때마다 프로세스를 띄우므로 길게 쉰다. */
const RETRY_CLAUDE_MS = 600_000;

export const HOUR_MS = 3_600_000;

export const FIVE_HOURS_MS = 5 * HOUR_MS;

/** 화면에 실리는 인증 파일 표기. 실제 경로(계정 이름이 든다)는 싣지 않는다. */
export const DEFAULT_CREDENTIALS_LABEL = '인증 파일(~/.claude/.credentials.json)';

/** 구독 API 호출. 시험에서 바꿔 끼운다. */
export type PlanFetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * 구독 사용률 조회 실패. **`message` 는 화면(`planError`)에 그대로 실리므로** 경로·토큰·응답 본문을 넣지 않는다.
 * 원인 예외도 붙이지 않는다(인증 파일 오류의 글에는 절대 경로가 든다).
 */
export class PlanFetchError extends Error {
  override readonly name = 'PlanFetchError';
  /** HTTP 상태(응답을 받았을 때). */
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

/** 로그인 파일을 쓸 수 없는 실패(없음, 읽기 실패, 형식 오류). Claude Code 에게 묻는 길로 넘어갈지 가른다. */
export class CredentialsError extends PlanFetchError {}

/** Claude Code 에게 물어도 구독 사용률을 얻지 못했다. */
export class ClaudeLimitsError extends PlanFetchError {}

/**
 * 화면에 보이는 조회 실패 글. 이 모듈이 만든 오류({@link PlanFetchError})는 글 그대로, 응답 시간 초과는 고정 글, 나머지는
 * 오류 이름만 — 다른 오류의 글에는 경로·주소가 들 수 있고, 헤더 값이 잘못됐다는 `fetch` 의 오류 글에는 토큰이 실릴 수 있다.
 */
export function planErrorText(e: unknown): string {
  if (e instanceof PlanFetchError) {
    return e.message;
  }
  if (e instanceof Error && e.name === 'TimeoutError') {
    return '구독 API 응답 시간 초과';
  }
  return e instanceof Error ? e.name : '알 수 없는 오류';
}

/** 조회 실패 뒤 물러서는 시간: Claude Code 에게 물은 것은 10분, 429(과다 호출)는 5분, 그 밖은 1분. */
export function retryDelayMs(e: unknown): number {
  if (e instanceof ClaudeLimitsError) {
    return RETRY_CLAUDE_MS;
  }
  return e instanceof PlanFetchError && e.status === 429 ? RETRY_429_MS : RETRY_MS;
}

/** 인증 파일 단계의 실패를 고정 글로 바꾼다(원래 글에는 절대 경로·파일 내용이 든다). */
export function credentialsError(e: unknown, label: string): PlanFetchError {
  if (e instanceof PlanFetchError) {
    return e;
  }
  if (e instanceof SyntaxError) {
    return new CredentialsError(`${label} 형식 오류`);
  }
  const code = isRecord(e) ? e.code : undefined;
  return new CredentialsError(code === 'ENOENT' ? `${label} 없음` : `${label} 읽기 실패`);
}

/** Claude Code 가 저장한 OAuth accessToken. 실패는 {@link credentialsError} 의 고정 글로 던진다. */
export async function readAccessToken(file: string, label: string = DEFAULT_CREDENTIALS_LABEL): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    throw credentialsError(e, label);
  }
  const oauth = isRecord(parsed) ? parsed.claudeAiOauth : undefined;
  const token = isRecord(oauth) ? oauth.accessToken : undefined;
  if (typeof token !== 'string' || token.trim() === '') {
    throw new CredentialsError(`${label}에 accessToken 없음`);
  }
  return token;
}

/** 구독 API 응답 본문. 형식 오류는 인증 파일 단계와 구분되는 고정 글로 던진다(본문은 글에 싣지 않는다). */
export function parseUsageBody(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new PlanFetchError('구독 API 응답 형식 오류');
  }
}

/**
 * 구독 API 를 한 번 부른다. 200 이 아니면 `HTTP <상태>`. 넘겨주는 응답(3xx)도 따라가지 않고 실패로 본다 — 토큰을 다른 곳에
 * 보내지 않게(Java `HttpClient` 의 기본값도 따라가지 않는다).
 */
export async function requestPlan(fetchFn: PlanFetch, token: string, timeoutMs: number): Promise<unknown> {
  // AbortSignal.timeout 을 쓰지 않는다 — Windows 의 Bun 이 그 타이머만 남은 기다림을 풀지 않았다(platform/deadline.ts)
  return withDeadline(timeoutMs, async (signal) => {
    const res = await fetchFn(PLAN_USAGE_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20', Accept: 'application/json' },
      redirect: 'manual',
      signal,
    });
    if (res.status !== 200) {
      throw new PlanFetchError(`HTTP ${res.status}`, res.status);
    }
    return parseUsageBody(await res.text());
  });
}

/** 구독 API 응답 → 화면 모양. 빠진 값은 0·null(Java 와 같다). */
export function planFromApi(body: unknown, fetchedAt: Date, timeZone: string): PlanUsage {
  const n = isRecord(body) ? body : {};
  const window = (w: unknown): PlanWindow => {
    const r = isRecord(w) ? w : {};
    const resetsAt = text(r.resets_at);
    return { percent: num(r.utilization) ?? 0, resetsAt, resetsAtText: resetText(resetsAt, timeZone) };
  };
  return {
    fiveHour: window(n.five_hour),
    sevenDay: window(n.seven_day),
    limits: records(n.limits).map((l) => ({
      kind: text(l.kind) ?? '',
      percent: num(l.percent) ?? 0,
      severity: text(l.severity) ?? '',
      resetsAt: text(l.resets_at),
      active: l.is_active === true || l.is_active === 'true',
    })),
    fetchedAt: fetchedAt.toISOString(),
    source: 'api',
  };
}

/**
 * 실행 중 받은 SDK 의 한도 정보(`rate_limit_event.rate_limit_info`) → 구독 사용률. 구독 API 를 못 읽을 때 추정치보다 먼저 쓴다
 * (macOS 의 Claude Code 는 토큰을 키체인에 두어 인증 파일이 없다).
 *
 * 쓸 수 있는 것은 **5시간 창(`rateLimitType: 'five_hour'`)의 값이고 사용률이 실려 있거나 거부(`rejected` → 100%)일 때뿐**이다.
 * 사용률(`utilization`)은 0~1 의 비율이다(Claude Code 2.1.336 의 메시지 설명 — 실측 전). 경고 문턱 아래에서는 사용률이 오지 않으므로
 * 그때는 null(→ 추정치). 5시간 창이 이미 리셋됐으면(리셋 시각을 모르면 받은 지 5시간이 지났으면) 버린다. 받은 지 3분이 넘으면
 * 「이전 값」이다(그 뒤의 사용은 모른다).
 */
export function planFromSdk(
  seen: { readonly at: Date; readonly info: Record<string, unknown> } | null,
  now: number,
  timeZone: string,
): PlanUsage | null {
  if (seen === null || seen.info.rateLimitType !== 'five_hour') {
    return null;
  }
  const { at, info } = seen;
  const resetsAt = typeof info.resetsAt === 'number' && info.resetsAt > 0 ? epochMs(info.resetsAt) : null;
  if (resetsAt !== null ? resetsAt <= now : now - at.getTime() >= FIVE_HOURS_MS) {
    return null;
  }
  let percent: number;
  if (info.status === 'rejected') {
    percent = 100;
  } else if (typeof info.utilization === 'number' && Number.isFinite(info.utilization)) {
    // 창의 상한을 넘겨 쓰면 1 보다 클 수 있다 — 화면에는 100% 까지만
    percent = Math.min(100, Math.max(0, Math.round(info.utilization * 1000) / 10));
  } else {
    return null;
  }
  const resetsIso = resetsAt === null ? null : new Date(resetsAt).toISOString();
  return {
    fiveHour: { percent, resetsAt: resetsIso, resetsAtText: resetText(resetsIso, timeZone) },
    sevenDay: null,
    limits: [],
    fetchedAt: at.toISOString(),
    source: 'sdk',
    ...(now - at.getTime() > PLAN_TTL_MS ? { stale: true } : {}),
  };
}

export const clampPct = (n: number): number => Math.min(100, Math.max(0, n));

/** 5시간 창이 리셋을 넘겼는지. 리셋 시각을 모르면 받은 지 5시간이 지났는지로 본다(Java 는 리셋 시각만 본다). */
export function windowPassed(plan: PlanUsage, now: number): boolean {
  const resetsAt = parseInstant(plan.fiveHour.resetsAt);
  if (resetsAt !== null) {
    return resetsAt < now;
  }
  const fetchedAt = parseInstant(plan.fetchedAt);
  return fetchedAt !== null && now - fetchedAt >= FIVE_HOURS_MS;
}

/** 시간대가 붙은 ISO 시각만 읽는다(Java `OffsetDateTime.parse` 처럼 — 날짜만 있는 글은 받지 않는다). */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;

function parseInstant(value: string | null): number | null {
  if (value === null || !ISO_INSTANT.test(value.trim())) {
    return null;
  }
  const ms = Date.parse(value.trim());
  return Number.isNaN(ms) ? null : ms;
}

/** 리셋 시각 글 `MM/dd HH:mm`. 읽을 수 없으면 null. */
export function resetText(iso: string | null, timeZone: string): string | null {
  const ms = parseInstant(iso);
  if (ms === null) {
    return null;
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}

/** 한도 이벤트의 시각은 초 단위다(밀리초로 온 값도 받는다). */
function epochMs(at: number): number {
  return at < 100_000_000_000 ? at * 1000 : at;
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function records(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? v.filter(isRecord) : [];
}

/** 숫자 또는 숫자 글. 아니면 null. */
export function num(v: unknown): number | null {
  if (typeof v === 'number') {
    return Number.isFinite(v) ? v : null;
  }
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** 글 또는 숫자의 글. 아니면(없음·null·객체) null. */
export function text(v: unknown): string | null {
  if (typeof v === 'string') {
    return v;
  }
  return typeof v === 'number' || typeof v === 'boolean' ? String(v) : null;
}
