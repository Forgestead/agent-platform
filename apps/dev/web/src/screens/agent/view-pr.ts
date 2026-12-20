import type { CiCheckView, CiDetail, IssueSessionView, MergeGateItemView, MergeGateView } from '@api/agent.ts';

import { ago, dur, fmt } from '../../lib/format.ts';
import { httpUrl } from './view-steps.ts';

/** 에이전트 화면의 계산: PR 탭과 병합 관문 절(순수 함수, 시험한다). */

export const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
export const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

// ---------------------------------------------------------------- PR 탭 · 병합 카드(3.5.0)

/** `ci_state` → [글, 색]. */
const CI_STATE: Readonly<Record<string, readonly [string, string]>> = {
  pending: ['CI 도는 중', 'run'],
  success: ['CI 통과', 'ok'],
  failure: ['CI 실패', 'err'],
  local_success: ['CI 없음 · 검사 명령 통과', 'ok'],
  local_failure: ['CI 없음 · 검사 명령 실패', 'err'],
  timeout: ['CI 시간 초과', 'err'],
  no_run: ['CI 가 돌지 않음', 'wait'],
  none: ['CI 없음 · 기계로 확인할 수 없음', 'gray'],
};
const PRESENCE: Readonly<Record<string, string>> = {
  required: '필수 체크',
  workflow: '워크플로',
  other: '다른 CI 설정',
  none: 'CI 없음 → 검사 명령',
};
const MERGE_STATE: Readonly<Record<string, string>> = {
  CLEAN: '병합 가능',
  BLOCKED: '보호 규칙에 막힘',
  DIRTY: '충돌',
  BEHIND: '기준 브랜치보다 뒤처짐',
  UNSTABLE: '필수가 아닌 체크 실패',
  HAS_HOOKS: '병합 훅 있음',
  UNKNOWN: 'GitHub 이 계산 중',
};
const MERGE_KIND: Readonly<Record<string, string>> = {
  human_button: '사람이 병합(병합 버튼·메신저)',
  human_github: '사람이 GitHub 에서 병합',
  unexpected: '예상하지 못한 병합',
  auto: '자동 병합',
};
const OUTCOME_CLS: Readonly<Record<string, string>> = { pass: 'ok', fail: 'err', pending: 'run' };
/** 지금 head 의 CI 결과가 없을 때(고침 I2) */
const NO_CI_FOR_HEAD = '이 커밋의 CI 결과 없음';

export const sha7 = (sha: string | null | undefined): string => (sha ? sha.slice(0, 7) : '—');

/** `ci_detail` 글(JSON — `CiDetail`). 못 읽거나 모양이 다르면 null(깨진 값에 화면이 내려가지 않게). */
export function parseCiDetail(raw: string | null | undefined): CiDetail | null {
  if (!raw) {
    return null;
  }
  try {
    const v: unknown = JSON.parse(raw);
    return v !== null && typeof v === 'object' && Array.isArray((v as { checks?: unknown }).checks) ? (v as CiDetail) : null;
  } catch {
    return null;
  }
}

/**
 * 저장된 CI 결과를 지금 head 기준으로 가른다(고침 I2): `fresh` 는 지금 head 의 것(head 를 모르는 옛 행은 그대로 믿는다),
 * `stale` 은 앞 커밋의 것 — 체크·로그·검사 명령 결과·병합 상태를 보여 주지 않는다(다른 커밋이 들어온 뒤 앞 커밋의 통과가 새 head 에 붙어 보이지 않게).
 */
export function ciOfHead(s: Pick<IssueSessionView, 'headSha' | 'ciDetail'>): {
  readonly fresh: CiDetail | null;
  readonly stale: CiDetail | null;
} {
  const d = parseCiDetail(s.ciDetail);
  if (d === null) {
    return { fresh: null, stale: null };
  }
  return s.headSha === null || d.headSha === s.headSha ? { fresh: d, stale: null } : { fresh: null, stale: d };
}

/** 체크 목록만으로 본 판정(CI 상태 칸이 빈 때 — 낯선 커밋으로 다시 들어온 병합 대기). 체크가 없으면 null. */
function checksVerdict(checks: readonly CiCheckView[]): readonly [string, string] | null {
  if (checks.length === 0) {
    return null;
  }
  if (checks.some((c) => c.outcome === 'fail')) {
    return CI_STATE.failure ?? null;
  }
  return checks.some((c) => c.outcome === 'pending') ? (CI_STATE.pending ?? null) : (CI_STATE.success ?? null);
}

/** CI 한 줄의 [글, 색]: CI 상태 칸 → (비었으면) 지금 head 의 체크 → 「CI 확인 전」. 앞 커밋의 결과만 있으면 「이 커밋의 CI 결과 없음」. */
export function ciLabel(s: Pick<IssueSessionView, 'ciState' | 'headSha' | 'ciDetail'>): readonly [string, string] {
  const { fresh, stale } = ciOfHead(s);
  if (stale !== null) {
    return [NO_CI_FOR_HEAD, 'gray'];
  }
  const byState = s.ciState ? CI_STATE[s.ciState] : undefined;
  return byState ?? (fresh !== null ? checksVerdict(fresh.checks) : null) ?? ['CI 확인 전', 'gray'];
}

export interface PrView {
  readonly url: string | null;
  /** `PR #34 · fix/12 → develop` */
  readonly title: string;
  readonly head: string;
  readonly ci: string;
  readonly ciCls: string;
  readonly since: string | null;
  readonly presence: string | null;
  readonly mergeState: string | null;
  readonly checks: readonly (CiCheckView & { readonly cls: string; readonly link: string | null })[];
  readonly local: { readonly command: string; readonly ok: boolean; readonly output: string; readonly elapsed: string } | null;
  readonly logs: readonly { readonly name: string; readonly tail: string | null; readonly url: string | null }[];
  /** 저장된 CI 결과가 앞 커밋의 것일 때의 안내(고침 I2 — 그때는 체크·로그를 비운다) */
  readonly stale: string | null;
  /** 병합 대기의 까닭(MERGE_WAIT 일 때만) */
  readonly reason: string | null;
  /** 병합 기록(병합됐을 때만) */
  readonly merged: string | null;
  /** 봇이 지금 head 로 자동 병합을 요청했는데 결과를 모른 채 병합 대기·CI 확인으로 돌아왔다(3.7.0) — 사람이 GitHub 에서 확인할 것 */
  readonly autoAttempt: string | null;
}

/**
 * 「PR」 탭(§7): PR 링크·head·CI 체크(또는 CI 없을 때의 검사 명령)·실패 로그 끝·병합 대기 까닭·병합 기록. PR 이 없으면 null.
 * 체크·로그·검사 명령 결과·병합 상태(`mergeState` — GitHub 이 읽은 때의 head 로 계산한 값)는 지금 head 의 것만 보인다(고침 I2).
 * 주소는 http(s) 만 링크로(`httpUrl`). 글은 React 가 이스케이프한다(이 함수는 HTML 을 만들지 않는다).
 */
export function prView(s: IssueSessionView, now: number): PrView | null {
  if (s.prNumber === null && s.prUrl === null) {
    return null;
  }
  const { fresh: d, stale } = ciOfHead(s);
  const [ci, ciCls] = s.prAutomation ? ciLabel(s) : ['PR 뒤 자동화 꺼짐 — CI 를 보지 않습니다', 'gray'];
  return {
    url: httpUrl(s.prUrl),
    title: `PR #${s.prNumber ?? '?'} · ${s.branchName ?? '?'} → ${s.baseBranch ?? s.defaultBranch ?? '?'}`,
    head: sha7(s.headSha),
    ci: [
      ci,
      s.prAutomation && s.ciFixRounds > 0 ? `CI 수정 ${s.ciFixRounds}회` : null,
      s.prAutomation && (s.syncRounds ?? 0) > 0 ? `기준 브랜치 합치기 ${s.syncRounds}회` : null,
    ]
      .filter((x) => x !== null)
      .join(' · '),
    ciCls,
    since: s.prAutomation && s.ciSince ? `${fmt(s.ciSince)} (${ago(s.ciSince, now)})` : null,
    presence: d?.presence
      ? `${PRESENCE[d.presence.kind] ?? d.presence.kind}${d.presence.names.length ? `: ${d.presence.names.join(', ')}` : ''}`
      : null,
    mergeState: d?.mergeState ? `${MERGE_STATE[d.mergeState] ?? d.mergeState} (${d.mergeState})` : null,
    checks: (d?.checks ?? []).map((c) => ({ ...c, cls: OUTCOME_CLS[c.outcome] ?? 'gray', link: httpUrl(c.url) })),
    local: d?.local ? { command: d.local.command, ok: d.local.ok, output: d.local.output, elapsed: dur(d.local.elapsedMs) } : null,
    logs: (d?.failure?.logs ?? []).map((l) => ({ name: l.name, tail: l.tail, url: httpUrl(l.url) })),
    stale:
      stale !== null
        ? `head ${sha7(s.headSha)} 의 CI 결과가 아직 없습니다 — 저장된 체크는 앞 커밋(${sha7(stale.headSha)})의 것이라 보여 주지 않습니다.`
        : null,
    reason: s.state === 'MERGE_WAIT' ? s.waitReason : null,
    merged:
      s.mergeKind !== null
        ? `${MERGE_KIND[s.mergeKind] ?? s.mergeKind} · ${sha7(s.mergeSha)}${s.mergedAt ? ` · ${fmt(s.mergedAt)}` : ''}`
        : null,
    autoAttempt: autoAttemptNote(s),
  };
}

/**
 * 봇의 자동 병합 요청이 결과를 모른 채 남았다(응답을 못 받았거나 재시작 — 시도 기록이 지금 head 그대로인 병합 대기·CI 확인).
 * 다음 PR 확인이 병합 여부를 맞추지만, 그 사이 사람이 「병합」을 누르기 전에 GitHub 에서 PR 을 보게 한다.
 */
function autoAttemptNote(
  s: Pick<IssueSessionView, 'state' | 'headSha' | 'mergeAttemptSha' | 'mergeAttemptAt' | 'mergeAttemptKind'>,
): string | null {
  if (
    s.mergeAttemptKind !== 'auto' ||
    !s.mergeAttemptSha ||
    s.mergeAttemptSha !== s.headSha ||
    (s.state !== 'MERGE_WAIT' && s.state !== 'CI_WAIT')
  ) {
    return null;
  }
  return `자동 병합을 시도했으나 결과를 확인하지 못했습니다(head ${sha7(s.mergeAttemptSha)}${s.mergeAttemptAt ? ` · ${fmt(s.mergeAttemptAt)}` : ''}) — 다음 확인이 병합 여부를 맞춥니다. 병합하기 전에 GitHub 에서 PR 을 확인하세요.`;
}

// ---------------------------------------------------------------- PR 탭의 「병합 관문」 절(3.7.0)

/** 관문 항목 key → 이름(서버가 준 `name` 이 없을 때, 통계의 「걸린 항목」). 서버의 이름과 같게 둔다 */
export const GATE_ITEM_NAMES: Readonly<Record<MergeGateItemView['key'], string>> = {
  target: '자동 병합 대상',
  same: '같은 변경',
  ci: 'CI 통과',
  review: '리뷰 통과',
  risk: '위험 규칙',
  state: '병합 가능 상태',
  brake: '브레이크',
};

/** 관문 항목 한 줄(화면용). `name`·`detail` 은 서버가 만든 글(일부는 사용자 설정·브랜치 이름) — 글 노드로만 그린다 */
export interface MergeGateRow {
  readonly key: string;
  readonly name: string;
  readonly ok: boolean;
  /** 통과 · 걸림 */
  readonly badge: string;
  readonly cls: string;
  readonly detail: string | null;
}

export interface MergeGatePane {
  /** 머리: 관찰 모드 — 자동이었다면 병합/보류 · 자동 병합 조건 통과/보류 */
  readonly title: string;
  readonly cls: string;
  readonly mode: 'observe' | 'on';
  readonly wouldMerge: boolean;
  readonly sha7: string;
  readonly headSha: string;
  /** 평가한 head 가 지금 head 인가(아니면 「앞 커밋」) */
  readonly current: boolean;
  /** 평가한 head 그대로인데 CI 상태가 통과가 아니다 — 표의 CI 판정은 평가 때의 것 */
  readonly ciChanged: boolean;
  /** 앞 커밋·CI 바뀜을 풀어 쓴 한 줄(없으면 null) */
  readonly note: string | null;
  /** 첫 평가가 지금 평가와 다르면(다른 head·다른 결론) 그 한 줄 */
  readonly first: string | null;
  readonly at: string;
  readonly rows: readonly MergeGateRow[];
  /** 걸린 항목 이름(순서대로) */
  readonly held: readonly string[];
}

const GATE_MODES: ReadonlySet<string> = new Set(['observe', 'on']);
const CI_PASSED: ReadonlySet<string> = new Set(['success', 'local_success']);

/** `merge_gate` 글(JSON — `MergeGateView`). 못 읽거나 모양이 다르면 null — 그때 화면은 관문 절을 숨긴다. */
export function parseMergeGate(raw: string | null | undefined): MergeGateView | null {
  if (!raw) {
    return null;
  }
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (v === null || typeof v !== 'object') {
    return null;
  }
  const g = v as Partial<Record<keyof MergeGateView, unknown>>;
  if (
    typeof g.headSha !== 'string' ||
    typeof g.mode !== 'string' ||
    !GATE_MODES.has(g.mode) ||
    typeof g.wouldMerge !== 'boolean' ||
    !Array.isArray(g.items)
  ) {
    return null;
  }
  return v as MergeGateView;
}

/** 관문의 결론 한 마디(모드마다). */
function gateVerdict(mode: 'observe' | 'on', wouldMerge: boolean): string {
  if (mode === 'observe') {
    return wouldMerge ? '관찰 모드 — 자동이었다면 병합' : '관찰 모드 — 자동이었다면 보류';
  }
  return wouldMerge ? '자동 병합 조건 통과' : '자동 병합 보류';
}

/**
 * 「PR」 탭의 병합 관문 절: 마지막 관문 평가(`merge_gate`)의 항목 표와 머리. 평가가 없거나 깨졌으면 null(절을 숨긴다).
 * 평가한 head 가 지금 head 가 아니면 「앞 커밋」, 그대로인데 CI 상태가 통과가 아니면 「평가 뒤 CI 가 바뀜」,
 * 첫 평가(`first`)가 지금 평가와 다르면(다른 head·다른 결론) 그 한 줄. 항목의 이름·근거는 글자 그대로 넘긴다(HTML 을 만들지 않는다).
 */
export function mergeGateView(s: Pick<IssueSessionView, 'mergeGate' | 'headSha' | 'ciState' | 'mergeKind'>): MergeGatePane | null {
  const g = parseMergeGate(s.mergeGate);
  if (g === null) {
    return null;
  }
  const rows = g.items
    .filter((it): it is MergeGateItemView => it !== null && typeof it === 'object')
    .map((it): MergeGateRow => {
      const ok = it.ok === true; // 모르는 값은 걸린 것으로(관문과 같은 쪽)
      return {
        key: str(it.key),
        name: strOrNull(it.name) ?? GATE_ITEM_NAMES[it.key] ?? (str(it.key) || '?'),
        ok,
        badge: ok ? '통과' : '걸림',
        cls: ok ? 'ok' : 'wait',
        detail: strOrNull(it.detail),
      };
    });
  const current = !s.headSha || g.headSha === s.headSha;
  const ciChanged = current && !CI_PASSED.has(s.ciState ?? '');
  const f =
    g.first !== null && typeof g.first === 'object' && typeof g.first.headSha === 'string' && typeof g.first.wouldMerge === 'boolean'
      ? g.first
      : null;
  const firstDiffers = f !== null && (f.headSha !== g.headSha || f.wouldMerge !== g.wouldMerge);
  const verdict = gateVerdict(g.mode, g.wouldMerge);
  let note: string | null = null;
  if (!current) {
    note = `이 평가는 앞 커밋(${sha7(g.headSha)})의 것입니다 — 지금 head ${sha7(s.headSha)} 는 관문을 지나지 않았습니다.`;
  } else if (ciChanged) {
    note = `평가한 뒤 CI 가 바뀌었습니다(지금: ${(s.ciState ? CI_STATE[s.ciState]?.[0] : undefined) ?? 'CI 확인 전'}) — 표의 CI 판정은 평가 때의 것입니다.`;
  }
  return {
    title: s.mergeKind === 'auto' && g.mode === 'on' && g.wouldMerge ? `${verdict} · 자동 병합함` : verdict,
    cls: g.wouldMerge ? 'ok' : 'wait',
    mode: g.mode,
    wouldMerge: g.wouldMerge,
    sha7: sha7(g.headSha),
    headSha: g.headSha,
    current,
    ciChanged,
    note,
    first:
      firstDiffers && f !== null
        ? `처음 평가: ${sha7(f.headSha)} · ${f.wouldMerge ? '조건 모두 통과' : '보류'}${f.at ? ` · ${fmt(f.at)}` : ''}`
        : null,
    at: fmt(g.at),
    rows,
    held: rows.filter((r) => !r.ok).map((r) => r.name),
  };
}

/** 병합 대기 카드의 관문 한 줄: 결론과 걸린 항목 이름(앞 커밋의 평가면 그렇다고). 평가가 없거나 깨졌으면 null. */
export function mergeGateSummary(s: Pick<IssueSessionView, 'mergeGate' | 'headSha' | 'ciState' | 'mergeKind'>): string | null {
  const v = mergeGateView(s);
  if (v === null) {
    return null;
  }
  const held = v.held.length > 0 ? `(${v.held.join(', ')})` : '';
  return `병합 관문: ${v.current ? '' : `앞 커밋(${v.sha7}) 평가 · `}${gateVerdict(v.mode, v.wouldMerge)}${held}`;
}
