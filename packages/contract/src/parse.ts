/**
 * 받은 소개서와 상태를 점검한다. 틀은 다른 판의 플랫폼이 준 것을 읽으므로 모양을 믿지 않는다.
 * 모르는 칸은 버리지 않고 지나친다(플랫폼이 먼저 새 칸을 낼 수 있다). 플랫폼의 시험도 이 함수로 자기 응답을 본다.
 */
import { HARNESS_MAX, HARNESS_TEXT_MAX, type HarnessCatalog } from './harness.ts';
import { type Manifest, SHORTCUT_MAX, validPlatformId } from './manifest.ts';
import { validPattern } from './phone.ts';
import { HITS_MAX, type SearchResult, SNIPPET_MAX } from './search.ts';
import { NOTICE_MAX, type Status, STEP_MAX } from './status.ts';
import type { ReceiveOptions } from './transfer.ts';

export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problems: readonly string[] };

type Rec = Readonly<Record<string, unknown>>;
type Check = (v: unknown) => string | null;

const isRec = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);

const text =
  (max: number): Check =>
  (v) =>
    typeof v === 'string' && v.trim() !== '' && v.length <= max ? null : `비지 않은 ${max}자 이하의 글이어야 합니다`;
const orNull =
  (check: Check): Check =>
  (v) =>
    v === null ? null : check(v);
const optional =
  (check: Check): Check =>
  (v) =>
    v === undefined ? null : check(v);
const oneOf =
  (...values: readonly string[]): Check =>
  (v) =>
    typeof v === 'string' && values.includes(v) ? null : `${values.join(', ')} 중 하나여야 합니다`;
const contract: Check = (v) => (Number.isInteger(v) && (v as number) > 0 ? null : '1 이상의 정수여야 합니다');
/** 플랫폼 안의 경로. `//host` 와 `\` 는 브라우저가 다른 사이트로 읽는다. */
const path: Check = (v) =>
  typeof v === 'string' && v.length <= 500 && /^\/(?!\/)[\x21-\x7e]*$/.test(v) && !v.includes('\\')
    ? null
    : '`/` 로 시작하는 경로여야 합니다';
const time: Check = (v) =>
  typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) && !Number.isNaN(Date.parse(v)) ? null : 'ISO 8601 시각이어야 합니다';
const patterns: Check = (v) =>
  Array.isArray(v) && v.every((p) => typeof p === 'string' && validPattern(p)) ? null : '`/api/…` 꼴의 목록이어야 합니다';

const names: Check = (v) =>
  Array.isArray(v) && v.length <= 10 && v.every((x) => text(40)(x) === null) ? null : '이름의 목록이어야 합니다';

const bool: Check = (v) => (typeof v === 'boolean' ? null : 'true 나 false 여야 합니다');

/** 화면의 style 에 그대로 넣으므로 `#rrggbb` 만 받는다 */
const color: Check = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? null : '`#rrggbb` 꼴이어야 합니다');

function fields(v: unknown, at: string, checks: Readonly<Record<string, Check>>): string[] {
  if (!isRec(v)) {
    return [`${at || '응답'}: 객체여야 합니다`];
  }
  return Object.entries(checks).flatMap(([key, check]) => {
    const problem = check(v[key]);
    return problem === null ? [] : [`${at === '' ? '' : `${at}.`}${key}: ${problem}`];
  });
}

function list(v: unknown, at: string, max: number, checks: Readonly<Record<string, Check>>): string[] {
  if (!Array.isArray(v)) {
    return [`${at}: 목록이어야 합니다`];
  }
  const out = v.flatMap((item, i) => fields(item, `${at}[${i}]`, checks));
  const ids = v.map((item) => (isRec(item) ? item.id : undefined)).filter((id) => typeof id === 'string');
  if (new Set(ids).size !== ids.length) {
    out.push(`${at}: id 가 겹칩니다`);
  }
  if (v.length > max) {
    out.push(`${at}: ${max}개까지입니다(받은 것 ${v.length}개)`);
  }
  return out;
}

const result = <T>(value: unknown, problems: readonly string[]): Parsed<T> =>
  problems.length === 0 ? { ok: true, value: value as T } : { ok: false, problems };

export function parseManifest(v: unknown): Parsed<Manifest> {
  const problems = fields(v, '', {
    contract,
    id: (id) => (typeof id === 'string' && validPlatformId(id) ? null : '플랫폼 id 로 쓸 수 없습니다'),
    name: text(60),
    label: text(12),
    version: text(40),
    // 메뉴에 그대로 그리므로 path 의 글자만 받는다
    icon: (d) => (typeof d === 'string' && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]{1,2000}$/.test(d) ? null : 'SVG path 의 d 여야 합니다'),
    home: path,
    search: optional(text(100)),
    receives: optional(names),
    harness: optional(bool),
  });
  const accent = isRec(v) && v.accent !== undefined ? fields(v.accent, 'accent', { dark: color, light: color }) : [];
  const shortcuts =
    isRec(v) && v.shortcuts !== undefined ? list(v.shortcuts, 'shortcuts', SHORTCUT_MAX, { label: text(12), href: path }) : [];
  const phone = isRec(v) ? fields(v.phone, 'phone', { block: patterns, allow: patterns }) : [];
  return result(v, [...problems, ...accent, ...shortcuts, ...phone]);
}

/** 받을 자리를 고르는 목록(transfer.ts) */
export function parseReceive(v: unknown): Parsed<ReceiveOptions> {
  const places: Check = (p) =>
    p === null || (Array.isArray(p) && p.length <= LIST_MAX && p.every((x) => text(PLACE_MAX)(x) === null))
      ? null
      : '이름의 목록이거나 null 이어야 합니다';
  return result(v, fields(v, '', { places, blocked: orNull(text(MESSAGE_MAX)) }));
}

/** 상태의 목록이 이보다 길면 받지 않는다(틀의 화면과 폰이 느려지지 않게). */
export const LIST_MAX = 200;
/** 글의 상한(자) */
export const TITLE_MAX = 300;
export const PLACE_MAX = 200;
export const ASK_MAX = 60;
export const MESSAGE_MAX = 500;
export const NOW_MAX = 200;
export const NEXT_MAX = 120;
export const STEP_NAME_MAX = 12;

const ITEM = { id: text(200), title: text(TITLE_MAX), href: path, at: time } as const;

const steps: Check = (v) =>
  Array.isArray(v) && v.length <= STEP_MAX && v.every((s) => text(STEP_NAME_MAX)(s) === null)
    ? null
    : `${STEP_NAME_MAX}자 이하의 이름 ${STEP_MAX}개까지여야 합니다`;

function projects(v: unknown): string[] {
  const problems = list(v, 'projects', LIST_MAX, {
    ...ITEM,
    steps,
    now: orNull(text(NOW_MAX)),
    auto: orNull(oneOf('on', 'paused', 'off')),
  });
  const each = (Array.isArray(v) ? v : []).filter(isRec).flatMap((p, i) => {
    const count = Array.isArray(p.steps) ? p.steps.length : 0;
    const inside = Number.isInteger(p.step) && (p.step as number) >= 0 && (p.step as number) < count;
    return [
      ...((count === 0 ? p.step === null : inside) ? [] : [`projects[${i}].step: steps 의 번호이거나, 단계가 없으면 null 이어야 합니다`]),
      ...(p.next === null
        ? []
        : fields(p.next, `projects[${i}].next`, {
            text: text(NEXT_MAX),
            href: path,
            mine: bool,
          })),
    ];
  });
  return [...problems, ...each];
}

export function parseStatus(v: unknown): Parsed<Status> {
  const problems = fields(v, '', { contract });
  if (!isRec(v)) {
    return result(v, problems);
  }
  return result(v, [
    ...problems,
    ...fields(v.health, 'health', { state: oneOf('ok', 'limited', 'error'), message: orNull(text(MESSAGE_MAX)) }),
    ...list(v.turns, 'turns', LIST_MAX, { ...ITEM, ask: text(ASK_MAX), place: orNull(text(PLACE_MAX)) }),
    ...(v.projects === undefined ? [] : projects(v.projects)),
    ...list(v.jobs, 'jobs', LIST_MAX, {
      ...ITEM,
      state: oneOf('running', 'queued'),
      place: orNull(text(PLACE_MAX)),
      claude: optional(bool),
    }),
    ...list(v.notices, 'notices', NOTICE_MAX, {
      ...ITEM,
      level: oneOf('ok', 'info', 'warn', 'error'),
      push: orNull(text(30)),
      pushKind: optional(oneOf('confirm', 'done', 'note')),
    }),
    ...(v.hold === undefined || v.hold === null
      ? []
      : fields(v.hold, 'hold', { kind: oneOf('paused', 'usage', 'order'), text: text(MESSAGE_MAX) })),
    ...(v.usage === undefined
      ? []
      : [
          ...fields(v.usage, 'usage', { at: time }),
          ...list(isRec(v.usage) ? v.usage.windows : undefined, 'usage.windows', 2, {
            id: oneOf('5h', '7d'),
            percent: (n) => (typeof n === 'number' && n >= 0 && n <= 100 ? null : '0~100 의 수여야 합니다'),
            resetsAt: orNull(time),
          }),
        ]),
  ]);
}

export function parseSearch(v: unknown): Parsed<SearchResult> {
  return result(v, [
    ...fields(v, '', { contract, total: (n) => (Number.isInteger(n) && (n as number) >= 0 ? null : '0 이상의 정수여야 합니다') }),
    ...(isRec(v)
      ? list(v.hits, 'hits', HITS_MAX, {
          ...ITEM,
          kind: text(20),
          place: orNull(text(PLACE_MAX)),
          snippet: orNull(text(SNIPPET_MAX)),
        })
      : []),
  ]);
}

/** 스킬과 MCP 의 목록(harness.ts) */
export function parseHarness(v: unknown): Parsed<HarnessCatalog> {
  const item = {
    id: (id: unknown) =>
      typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ? null : '영문 소문자, 숫자, `-`, `_` 여야 합니다',
    description: orNull(text(HARNESS_TEXT_MAX)),
    enabled: bool,
  };
  const lists = isRec(v) ? [...list(v.skills, 'skills', HARNESS_MAX, item), ...list(v.mcp, 'mcp', HARNESS_MAX, item)] : [];
  return result(v, [...fields(v, '', { contract }), ...lists]);
}
