import type { AgentDiff, IssueSessionView, PrReviewView } from '@api/agent.ts';

import { fmt } from '../../lib/format.ts';
import { ciLabel, ciOfHead, mergeGateSummary, sha7, str, strOrNull } from './view-pr.ts';
import { httpUrl } from './view-steps.ts';

/** 에이전트 화면의 계산: PR 탭의 리뷰 절, 병합 카드, Diff 머리(순수 함수, 시험한다). */

// ---------------------------------------------------------------- PR 탭의 「리뷰」 절(3.6.0)

const ENGINE_NAME: Readonly<Record<string, string>> = { 'code-review': '/code-review', builtin: '내장 리뷰어', rules: '맞춤 규칙' };
/** 심각도 → [글, 색]. important 만 병합을 막는다(판정에 센다). */
const SEVERITY: Readonly<Record<string, readonly [string, string]>> = {
  important: ['중요', 'err'],
  pre_existing: ['기존 버그', 'wait'],
  nit: ['사소', 'gray'],
};
const SEVERITY_RANK: Readonly<Record<string, number>> = { important: 0, pre_existing: 1, nit: 2 };
const VERDICT: Readonly<Record<string, readonly [string, string]>> = {
  pass: ['통과', 'ok'],
  fail: ['지적 있음', 'err'],
  none: ['판정 없음', 'wait'],
};
const DISPOSITION: Readonly<Record<string, readonly [string, string]>> = { fix: ['수정됨', 'ok'], rebutted: ['반박', 'wait'] };

export interface ReviewFindingRow {
  readonly severity: string;
  readonly severityCls: string;
  /** `파일:줄`(줄을 모르면 파일만) */
  readonly where: string;
  readonly summary: string;
  readonly scenario: string | null;
  /** 주 차례가 아닌 차례가 낸 지적의 이름표(맞춤 규칙). 주 차례면 null */
  readonly source: string | null;
  /** 이 PR 이 바꾸지 않은 파일의 지적 — 판정에 세지 않는다(흐리게) */
  readonly outOfRange: boolean;
  /** 처리 [글, 색]: 고침 · 반박 · (범위 밖) 세지 않음. 없으면 null */
  readonly disposition: readonly [string, string] | null;
}

export interface ReviewRoundView {
  readonly id: number;
  /** `리뷰 2회차` */
  readonly title: string;
  /** `/code-review · low` */
  readonly engine: string;
  readonly sha7: string;
  readonly headSha: string;
  /** 지금 head 를 리뷰한 회차인가(아니면 앞 커밋의 리뷰) */
  readonly current: boolean;
  readonly verdict: string;
  readonly verdictCls: string;
  /** 온전히 돌지 못했다 — `why` 를 경고로 보인다 */
  readonly incomplete: boolean;
  readonly why: string | null;
  /** `지적 3건 · 병합을 막는 지적 1건 · 범위 밖 1건`(지적이 없으면 `지적 없음`) */
  readonly counts: string;
  readonly findings: readonly ReviewFindingRow[];
  readonly rebuttal: string | null;
  readonly raw: string | null;
  readonly at: string;
}

/**
 * 「PR」 탭의 리뷰 절: 회차마다(최근 위) 머리(엔진/수준·SHA·판정)·지적·반박·원문. 지적은 범위 안의 것을 심각도 순으로 먼저, 범위 밖을 뒤에.
 * **요약·시나리오·까닭·반박·원문·파일 이름은 모델이 쓴 글이다** — 이 함수는 글자를 그대로 넘기고 HTML 을 만들지 않는다
 * (화면은 React 의 글 노드로만 그린다). 모양이 다른 값(옛 행·깨진 JSON)은 빈 값으로 읽는다(화면이 내려가지 않게).
 */
export function reviewsView(reviews: readonly PrReviewView[] | null | undefined, s: Pick<IssueSessionView, 'headSha'>): ReviewRoundView[] {
  if (!Array.isArray(reviews)) {
    return [];
  }
  return [...reviews]
    .filter((r): r is PrReviewView => r !== null && typeof r === 'object')
    .sort((a, b) => (b.round ?? 0) - (a.round ?? 0) || (b.id ?? 0) - (a.id ?? 0))
    .map((r): ReviewRoundView => {
      const raw = Array.isArray(r.findings) ? r.findings.filter((f) => f !== null && typeof f === 'object') : [];
      const ranked = raw
        .map((f, i) => ({ f, i, key: (f.inRange === false ? 10 : 0) + (SEVERITY_RANK[f.severity] ?? 3) }))
        .sort((a, b) => a.key - b.key || a.i - b.i);
      const findings = ranked.map(({ f }): ReviewFindingRow => {
        const out = f.inRange === false;
        const [severity, severityCls] = SEVERITY[f.severity] ?? [str(f.severity) || '?', 'gray'];
        return {
          severity,
          severityCls,
          where: `${str(f.file) || '(파일 없음)'}${typeof f.line === 'number' ? `:${f.line}` : ''}`,
          summary: str(f.summary),
          scenario: strOrNull(f.scenario),
          source: f.source === 'rules' ? (ENGINE_NAME.rules ?? null) : null,
          outOfRange: out,
          disposition: out ? ['세지 않음', 'gray'] : f.disposition ? (DISPOSITION[f.disposition] ?? null) : null,
        };
      });
      const blocking = raw.filter((f) => f.inRange !== false && f.severity === 'important').length;
      const outside = raw.filter((f) => f.inRange === false).length;
      const [verdict, verdictCls] = VERDICT[r.verdict] ?? [str(r.verdict) || '?', 'gray'];
      return {
        id: r.id,
        title: `리뷰 ${r.round}회차`,
        engine: `${ENGINE_NAME[r.engine] ?? str(r.engine)} · ${str(r.level)}`,
        sha7: sha7(r.headSha),
        headSha: str(r.headSha),
        current: !!s.headSha && r.headSha === s.headSha,
        verdict,
        verdictCls,
        incomplete: r.ranOk !== true,
        why: strOrNull(r.why),
        counts:
          raw.length === 0
            ? '지적 없음'
            : [`지적 ${raw.length}건`, `병합을 막는 지적 ${blocking}건`, ...(outside > 0 ? [`범위 밖 ${outside}건`] : [])].join(' · '),
        findings,
        rebuttal: strOrNull(r.rebuttal),
        raw: strOrNull(r.raw),
        at: fmt(r.createdAt),
      };
    });
}

/** 병합 대기 카드에 보이는 지적 수. 나머지는 「PR」 탭에서 본다 */
const OPEN_FINDINGS_MAX = 3;

export interface OpenReviewView {
  readonly title: string;
  readonly findings: readonly Pick<ReviewFindingRow, 'where' | 'summary'>[];
  /** 카드에 보이지 않은 지적 수 */
  readonly more: number;
  /** 「지적 수정 요청」이 보내는 피드백(지적 전부) */
  readonly request: string;
}

const short = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/**
 * 병합을 막는 지적이 남은 채 병합 대기에 왔는가: 마지막 리뷰의 범위 안 important. 없으면 null.
 * 마지막 리뷰가 앞 커밋의 것이면 그 뒤에 고쳤을 수 있으니 「리뷰하지 않음」으로 알린다. 지적은 모델이 쓴 글이라 글 노드로만 그린다.
 */
export function openReviewView(
  reviews: readonly PrReviewView[] | null | undefined,
  s: Pick<IssueSessionView, 'state' | 'headSha'>,
): OpenReviewView | null {
  const last = s.state === 'MERGE_WAIT' ? reviewsView(reviews, s)[0] : undefined;
  const open = (last?.findings ?? []).filter((f) => !f.outOfRange && f.severityCls === 'err');
  if (last === undefined || open.length === 0) {
    return null;
  }
  return {
    title: last.current
      ? `병합을 막는 리뷰 지적 ${open.length}건이 남아 있습니다. 병합하기 전에 확인해 주세요.`
      : `이전 커밋(${last.sha7})의 리뷰에 병합을 막는 지적 ${open.length}건이 있었고, 그 뒤의 커밋은 리뷰하지 않았습니다. 병합하기 전에 확인해 주세요.`,
    findings: open.slice(0, OPEN_FINDINGS_MAX).map((f) => ({ where: f.where, summary: short(f.summary, 200) })),
    more: Math.max(0, open.length - OPEN_FINDINGS_MAX),
    request: [
      '남은 리뷰 지적을 하나씩 코드에서 확인하고 맞으면 수정해 주세요.',
      ...open.map(
        (f) => `- ${f.where} — ${short(f.summary, 600)}${f.scenario === null ? '' : ` — 실패하는 경우: ${short(f.scenario, 400)}`}`,
      ),
    ].join('\n'),
  };
}

export interface MergeCardView {
  readonly sha7: string;
  readonly base: string;
  /** 보호 규칙에 막힘 — 「병합」 대신 「GitHub 에서 병합」 링크(§7). 지금 head 의 CI 결과에서만 읽는다 */
  readonly blocked: boolean;
  /** 충돌 — GitHub 에서 풀어야 한다(봇의 충돌 해결은 4단계) */
  readonly dirty: boolean;
  readonly prUrl: string | null;
  /** CI 한 줄 — 지금 head 의 결과만(고침 I2: 앞 커밋의 것이면 「이 커밋(…)의 CI 결과 없음」) */
  readonly ci: string;
  /** 병합 관문 한 줄(3.7.0 — 결론과 걸린 항목 이름). 평가가 없거나 깨졌으면 null */
  readonly gate: string | null;
}

export function mergeCardView(
  s: Pick<IssueSessionView, 'headSha' | 'baseBranch' | 'defaultBranch' | 'prUrl' | 'ciDetail' | 'ciState' | 'mergeGate' | 'mergeKind'>,
): MergeCardView {
  const { fresh, stale } = ciOfHead(s);
  let ci: string;
  if (stale !== null) {
    ci = `이 커밋(${sha7(s.headSha)})의 CI 결과 없음`;
  } else {
    const checks = fresh?.checks ?? [];
    // 필수 체크의 실패는 「필수」를 단다 — 필수가 아닌 체크만 실패했으면 판정(필수만 본다)은 통과다
    const failed = checks.filter((c) => c.outcome === 'fail').map((c) => (c.required ? `${c.name}(필수)` : c.name));
    ci =
      ciLabel(s)[0] +
      (checks.length ? ` · 체크 ${checks.filter((c) => c.outcome === 'pass').length}/${checks.length} 통과` : '') +
      (failed.length ? ` · 실패: ${failed.join(', ')}` : '');
  }
  return {
    sha7: sha7(s.headSha),
    base: s.baseBranch ?? s.defaultBranch ?? '기준 브랜치',
    // 병합 상태도 지금 head 의 것만 — 앞 커밋의 BLOCKED 로 「병합」 버튼을 감추지 않는다(모르면 버튼을 두고, 못 합치면 서버가 까닭과 함께 거부한다)
    blocked: fresh?.mergeState === 'BLOCKED',
    dirty: fresh?.mergeState === 'DIRTY',
    prUrl: httpUrl(s.prUrl),
    ci,
    gate: mergeGateSummary(s),
  };
}

/** 「병합」 확인 창의 글. 남은 지적이 있으면 그것부터 적는다. */
export function mergeConfirm(
  s: Pick<IssueSessionView, 'projectPath' | 'issueNumber' | 'prNumber' | 'headSha' | 'baseBranch' | 'defaultBranch'>,
  open: OpenReviewView | null = null,
): string {
  const warning =
    open === null
      ? ''
      : `${[open.title, ...open.findings.map((f) => `· ${f.where} — ${f.summary}`), ...(open.more > 0 ? [`· 외 ${open.more}건`] : [])].join('\n')}\n\n`;
  return (
    warning +
    `${s.projectPath}#${s.issueNumber}의 PR #${s.prNumber ?? '?'}를 ${s.baseBranch ?? s.defaultBranch ?? '기준 브랜치'}에 병합할까요?\n` +
    `head ${sha7(s.headSha)} — PR head가 이 SHA 그대로일 때만 병합합니다. 병합하면 이슈를 닫고, 설정에 따라 브랜치를 삭제합니다.`
  );
}

/** Diff 탭 머리의 「어느 커밋의 diff 인가」. */
export interface DiffHeadView {
  /**
   * head — PR 단계의 범위 diff, 그 커밋을 보여 준다 · missing — 이 PC 에 그 커밋의 변경이 없다(diff 없음) ·
   * mismatch — 받은 diff 의 커밋이 세션의 지금 head 와 다르다(다시 읽어야 한다)
   */
  readonly kind: 'head' | 'missing' | 'mismatch';
  /** diff 의 커밋(7자)과 전체 값(`title`) */
  readonly sha7: string;
  readonly full: string;
  /** mismatch 일 때 세션의 지금 head(7자) */
  readonly now: string | null;
  readonly text: string;
  /** GitHub 에서 확인할 PR 주소(http·https 만) */
  readonly prUrl: string | null;
}

/**
 * Diff 탭 머리: PR 단계의 diff(`origin/<기준>...<head>`)면 어느 커밋 기준인지 보여 준다 — 「병합 (SHA 7자)」 버튼과 눈으로 맞춰 보게.
 * 이 PC 에 그 커밋의 변경이 없으면(`missing` — 다른 사람의 커밋이 들어온 직후) 다른 커밋의 diff 로 대신하지 않고 GitHub 에서 보라고 알린다.
 * 받은 diff 의 커밋이 세션의 지금 head 와 다르면 `mismatch`(화면이 다시 읽는다). PR 단계가 아니면(작업트리·커밋 diff) null.
 */
export function diffHeadView(
  d: Partial<Pick<AgentDiff, 'head' | 'missing'>>,
  s: Pick<IssueSessionView, 'headSha' | 'prUrl' | 'baseBranch' | 'defaultBranch'>,
): DiffHeadView | null {
  const missing = d.missing === true;
  const full = d.head || (missing ? s.headSha : null) || null;
  if (full === null) {
    return missing
      ? {
          kind: 'missing',
          sha7: '—',
          full: '',
          now: null,
          text: '이 PC에 PR head의 변경이 없어 diff를 보여 주지 못합니다. 병합하기 전에 GitHub에서 변경 내용을 확인하세요.',
          prUrl: httpUrl(s.prUrl),
        }
      : null;
  }
  const base = { sha7: sha7(full), full, prUrl: httpUrl(s.prUrl) };
  if (s.headSha && s.headSha !== full) {
    return {
      ...base,
      kind: 'mismatch',
      now: sha7(s.headSha),
      text: `이 diff는 head ${sha7(full)}의 것인데 세션의 지금 head는 ${sha7(s.headSha)}입니다 — 「병합」 버튼의 커밋과 다릅니다. 탭을 다시 열어 새로 읽거나 GitHub에서 확인하세요.`,
    };
  }
  if (missing) {
    return {
      ...base,
      kind: 'missing',
      now: null,
      text: `이 PC에 head ${sha7(full)}의 변경이 없어 diff를 보여 주지 못합니다(다른 커밋의 diff로 대신하지 않습니다). 병합하기 전에 GitHub에서 변경 내용을 확인하세요.`,
    };
  }
  return { ...base, kind: 'head', now: null, text: `PR의 전체 변경(${s.baseBranch ?? s.defaultBranch ?? '기준 브랜치'} 와의 차이)` };
}
