import { type DesignGlance, type DesignQuestion, glanceOf, questionsOf, typeName } from '@forgestead/ui/design/brief.ts';

import type { Tone } from './format.ts';
import { clip } from './format.ts';
import { href } from './route.ts';
import type { RawEvent } from './timeline.ts';

/** dev 의 응답에서 쓰는 칸과 계산. 모양은 dev `server/src/api/`(agent, lists, research, workspace, usage)를 따른다. */

export interface DevSession {
  readonly id: number;
  /** `owner/repo` */
  readonly projectPath: string;
  readonly issueNumber: number;
  readonly issueTitle: string | null;
  readonly issueUrl: string | null;
  readonly state: string;
  readonly designText: string | null;
  readonly changeSummary: string | null;
  readonly prUrl: string | null;
  readonly headSha: string | null;
  readonly waitReason: string | null;
  readonly lastError: string | null;
  readonly updatedAt: string;
  readonly waiting: boolean;
  readonly active: boolean;
  /** CI 결과와 병합 관문의 평가(JSON 글) */
  readonly ciDetail?: string | null;
  readonly mergeGate?: string | null;
}
export interface DevOverview {
  readonly enabled: boolean;
  readonly busyIds: readonly number[];
  readonly sessions: readonly DevSession[];
}
export interface DevSessionDetail {
  readonly session: DevSession | null;
  readonly events: readonly RawEvent[];
  readonly busy: boolean;
  readonly running: { readonly stage: string } | null;
  /** PR 리뷰 기록(최근 순, dev 3.6.0 부터) */
  readonly reviews?: readonly DevReview[];
}
export interface DevReview {
  readonly round: number;
  readonly headSha: string;
  readonly findings: readonly {
    readonly file: string;
    readonly line: number | null;
    readonly severity: string;
    readonly summary: string;
    readonly inRange: boolean;
  }[];
}

/** 이슈 작업 중 대화(`GET /api/agent/sessions/:id/chat`, dev 3.10.0 부터) */
export interface SessionChat {
  readonly items: readonly {
    readonly id: number;
    readonly from: 'user' | 'agent';
    readonly text: string;
    readonly at: string | number;
    readonly status: 'waiting' | 'delivered' | 'dropped' | null;
  }[];
  /** 지금 말하면 어떻게 전해지는가. null 이면 받지 않는다 */
  readonly delivery: 'live' | 'feedback' | 'queued' | null;
  /** 지금 말하면 어떻게 되는지 알리는 한 줄 */
  readonly hint: string;
}

export interface AskRow {
  readonly id: number;
  readonly question: string;
  readonly projects: readonly string[];
  readonly state: string;
  readonly followups: number;
  readonly updatedAt: string;
}
export interface AskList {
  readonly enabled: boolean;
  readonly threads: readonly AskRow[];
  readonly runningId: number | null;
}
export interface AskOptions {
  readonly enabled: boolean;
  readonly projects: readonly string[];
  readonly models: readonly string[];
  readonly defaultModel: string;
}
export interface AskThread {
  readonly rootId: number;
  readonly items: readonly {
    readonly id: number;
    readonly question: string;
    readonly resultMd: string | null;
    /** 첨부한 사진의 이름(쉼표 구분) */
    readonly attachments?: string | null;
    readonly lastError: string | null;
    readonly state: string;
    readonly createdAt: string;
    readonly active: boolean;
  }[];
  /** 항목마다의 활동 기록 id(`RawEvent.sessionId`), 항목과 같은 순서 */
  readonly eventIds: readonly number[];
  readonly events: readonly RawEvent[];
}

export interface WorkspaceRow {
  readonly id: number;
  readonly name: string;
  readonly path: string;
  readonly mode: string;
  readonly exists: boolean;
  readonly runningThread: number | null;
  readonly waiting: number;
}
export type WorkspaceList =
  { readonly enabled: false; readonly reason: string } | { readonly enabled: true; readonly workspaces: readonly WorkspaceRow[] };
export interface WorkspaceThreadRow {
  readonly workspaceId: number;
  readonly id: number;
  readonly title: string;
  readonly state: string;
  readonly turns: number;
  readonly updatedAt: string;
}
export interface WorkspaceThread {
  readonly threadId: number;
  readonly workspaceId: number;
  readonly turns: readonly {
    readonly id: number;
    readonly question: string;
    readonly answerMd: string | null;
    /** 첨부한 사진의 이름(쉼표 구분). 코드 대화는 dev 3.17.0 부터 준다 */
    readonly attachments?: string | null;
    readonly lastError: string | null;
    readonly state: string;
    readonly createdAt: string | null;
    readonly active: boolean;
  }[];
  readonly events: readonly RawEvent[];
  readonly pending: readonly { readonly id: number; readonly tool: string; readonly summary: string; readonly detail: string }[];
}

export interface Routine {
  readonly id: number;
  readonly name: string;
  readonly question: string;
  readonly days: readonly string[];
  readonly runAt: string;
  readonly enabled: boolean;
  readonly lastRunAt: string | null;
  readonly lastJobId: number | null;
}

export interface IssueProjects {
  readonly enabled: boolean;
  readonly projects: readonly { readonly path: string; readonly error?: string }[];
}
export interface OpenIssue {
  readonly iid: number;
  readonly title: string;
  readonly labels: readonly string[];
  readonly blocked?: string;
  readonly sessionId?: number;
  readonly state?: string;
  readonly active?: boolean;
}
export type OpenIssues =
  | { readonly ok: false; readonly result: string }
  | {
      readonly ok: true;
      readonly target: boolean;
      readonly archived: boolean;
      readonly label: string;
      readonly issues: readonly OpenIssue[];
    };

/** 대상으로 고를 수 있는 내 GitHub 저장소(`GET /api/issues-repos`) */
export type RepoList =
  | { readonly ok: false; readonly reason: string }
  | { readonly ok: true; readonly repos: readonly { readonly path: string; readonly archived: boolean; readonly selected: boolean }[] };

/** 알림함(`GET /api/notifications`) 한 건 */
export interface Notice {
  readonly id: number;
  readonly kind: string;
  readonly level: string;
  readonly title: string;
  readonly body: string | null;
  /** dev 화면의 주소 */
  readonly link: string | null;
  readonly at: number;
}

const STATES: Readonly<Record<string, string>> = {
  NEW: '대기열',
  PREPARING: '선분석 중',
  READY: '설계 준비됨',
  ANALYZING: '분석 중',
  DESIGN_WAIT: '설계 확인 대기',
  FIXING: '수정 중',
  VERIFYING: '검증 중',
  REVIEW_WAIT: '변경 확인 대기',
  PUSHING: '푸시 중',
  CI_WAIT: 'CI 확인 중',
  PR_REVIEWING: 'PR 리뷰 중',
  PR_FIXING: 'PR 수정 중',
  MERGE_WAIT: '병합 확인 대기',
  MERGING: '병합 중',
  DONE: '완료',
  ABORTED: '중단됨',
  FAILED: '실패',
};
const WAITS = new Set(['DESIGN_WAIT', 'REVIEW_WAIT', 'MERGE_WAIT']);
const SHA = /^[0-9a-f]{40}$/;

export const stateName = (s: string): string => STATES[s] ?? s;
export const repoName = (path: string): string => path.split('/').pop() ?? path;
export const sessionRef = (s: DevSession): string => `${repoName(s.projectPath)}#${s.issueNumber}`;

export function stateTone(s: string): Tone {
  return s === 'DONE' ? 'done' : s === 'FAILED' ? 'fail' : s === 'ABORTED' ? 'muted' : WAITS.has(s) ? 'wait' : 'run';
}

const DAYS: Readonly<Record<string, string>> = { MON: '월', TUE: '화', WED: '수', THU: '목', FRI: '금', SAT: '토', SUN: '일' };

/** 루틴의 예약 글. 요일이 비면 매일이다 */
export function schedule(r: Pick<Routine, 'enabled' | 'days' | 'runAt'>): string {
  const days = r.days.length === 0 || r.days.length === 7 ? '매일' : r.days.map((d) => DAYS[d] ?? d).join(', ');
  return r.enabled ? `${days} ${r.runAt}` : '예약 꺼짐';
}

/** 조사와 코드 대화의 상태 */
export function askState(state: string): { readonly label: string; readonly tone: Tone } {
  switch (state) {
    case 'DONE':
      return { label: '답변 완료', tone: 'done' };
    case 'FAILED':
      return { label: '실패', tone: 'fail' };
    case 'ABORTED':
      return { label: '중단', tone: 'muted' };
    case 'NEW':
      return { label: '대기 중', tone: 'run' };
    default:
      return { label: '답변 중', tone: 'run' };
  }
}

/** 계획(목표를 이슈로 나눠 차례로 진행한다) */
export interface PlanRow {
  readonly id: number;
  readonly project: string;
  readonly title: string;
  readonly state: string;
  readonly note: string | null;
  readonly held: boolean;
  readonly waiting: string | null;
  readonly finished: number;
  readonly total: number;
  readonly current: string | null;
  /** 지금 차례의 이슈 세션과 이 계획이 만든 세션 전부(dev 3.35.0 부터) */
  readonly currentSession?: { readonly id: number; readonly state: string } | null;
  readonly sessionIds?: readonly number[];
  readonly updatedAt: string;
}
export interface PlanList {
  /** 이슈로 나눌 수 있는가 */
  readonly enabled: boolean;
  readonly plans: readonly PlanRow[];
}
export interface Plan extends PlanRow {
  readonly goal: string;
  readonly summary: string;
  readonly issues: readonly {
    readonly id: number;
    readonly title: string;
    readonly body: string;
    readonly state: string;
    readonly url: string | null;
    readonly session: { readonly id: number } | null;
  }[];
}
const PLANS: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  DRAFTING: { label: '이슈로 나누는 중', tone: 'run' },
  REVIEW: { label: '승인 대기', tone: 'wait' },
  RUNNING: { label: '진행 중', tone: 'run' },
  PAUSED: { label: '일시정지', tone: 'wait' },
  DONE: { label: '완료', tone: 'done' },
  CLOSED: { label: '닫힘', tone: 'muted' },
  FAILED: { label: '실패', tone: 'fail' },
};
export const planState = (s: string): { readonly label: string; readonly tone: Tone } => PLANS[s] ?? { label: s, tone: 'muted' };
export const planOpen = (s: string): boolean => s !== 'DONE' && s !== 'CLOSED';
/** 사람이 정해야 다음으로 가는 계획(개발 플랫폼의 `planAsk` 와 같은 규칙) */
export const planWaits = (p: PlanRow): boolean =>
  p.state === 'REVIEW' || p.state === 'FAILED' || (p.state === 'PAUSED' && !p.held) || (p.state === 'RUNNING' && p.note !== null);

/** 이슈 후보(배포와 CI 의 실패, 다른 플랫폼이 보낸 것) */
export interface Candidate {
  readonly id: number;
  readonly project: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly url: string | null;
  readonly from: string | null;
  readonly at: string;
}
const CANDIDATES: Readonly<Record<string, string>> = { deploy: '배포 실패', ci: 'CI 실패', dependency: '의존성', sent: '보내온 것' };
export const candidateKind = (k: string): string => CANDIDATES[k] ?? k;

export type SessionStep = 'design' | 'review' | 'merge';

/** 지금 사람이 무엇을 확인할 차례인가. 확인할 차례가 아니면 null */
export function stepOf(s: Pick<DevSession, 'waiting' | 'state'>): SessionStep | null {
  if (!s.waiting) {
    return null;
  }
  return s.state === 'DESIGN_WAIT' ? 'design' : s.state === 'REVIEW_WAIT' ? 'review' : s.state === 'MERGE_WAIT' ? 'merge' : null;
}

export interface Part {
  readonly title: string;
  readonly body: string;
}

/** 에이전트의 글을 `## 제목` 으로 나눈다. 첫 제목 앞의 글은 제목이 빈 조각이다. 코드 블록 안의 `##` 는 제목이 아니다 */
export function partsOf(text: string): readonly Part[] {
  const out: { title: string; lines: string[] }[] = [{ title: '', lines: [] }];
  let code = false;
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      code = !code;
    }
    const title = code ? null : /^##\s+(.+?)\s*#*$/.exec(line)?.[1];
    if (title == null) {
      out.at(-1)!.lines.push(line);
    } else {
      out.push({ title, lines: [] });
    }
  }
  return out.map((p) => ({ title: p.title, body: p.lines.join('\n').trim() })).filter((p) => p.body !== '');
}

/** 확인 화면이 먼저 보일 것과 접어 둘 것 */
export interface SessionBrief {
  /** 답해야 할 것. 없으면 null */
  readonly ask: string | null;
  /** 접지 않고 보일 핵심 */
  readonly main: readonly Part[];
  readonly rest: readonly Part[];
  /** 표와 그림으로 보일 설계의 「한눈에」(dev 3.37.0 부터). 없거나 읽지 못하면 null 이고 `main` 을 글로 보인다 */
  readonly glance: DesignGlance | null;
  /** 답해야 할 것을 선택지로 읽은 것. 모양이 다르면 null 이고 `ask` 를 글로 보인다 */
  readonly choices: readonly DesignQuestion[] | null;
}

const NOTHING = /^[-*\s]*(없음|없습니다|해당 없음)[.\s]*$/;
const MAIN: Readonly<Record<'design' | 'review', readonly string[]>> = {
  design: ['수정 설계', '영향'],
  review: ['변경 요약', '검증 결과'],
};

/** 설계의 「작업 유형」(fix, feat 같은 한 마디). 제목 위에 작게 보이고 본문에서는 뺀다 */
const KIND = '작업 유형';
export const kindOf = (design: string | null): string =>
  partsOf(design ?? '')
    .find((p) => p.title === KIND)
    ?.body.split('\n')[0] ?? '';

/** 작업 유형을 사람이 읽는 말로. 모르는 말이면 쓰인 그대로 */
export const kindName = (design: string | null): string => typeName(kindOf(design)) ?? kindOf(design);

const GLANCE = '한눈에';

/** 정해진 제목이 하나도 없으면(옛 글이거나 모양이 다르면) 글 전체를 그대로 보인다 */
export function briefOf(step: 'design' | 'review', text: string | null): SessionBrief {
  const parts = partsOf(text ?? '');
  const ask = parts.find((p) => p.title.startsWith('확인 필요')) ?? null;
  const at = step === 'design' ? parts.find((p) => p.title === GLANCE) : undefined;
  const glance = at === undefined ? null : glanceOf(at.body);
  const main = MAIN[step].flatMap((t) => parts.filter((p) => p.title.startsWith(t)));
  if (main.length === 0 && ask === null) {
    return {
      ask: null,
      main: (text ?? '').trim() === '' ? [] : [{ title: '', body: text!.trim() }],
      rest: [],
      glance: null,
      choices: null,
    };
  }
  const asked = ask === null || NOTHING.test(ask.body) ? null : ask.body;
  return {
    ask: asked,
    main,
    rest: parts.filter((p) => p !== ask && p.title !== KIND && !main.includes(p) && (glance === null || p !== at)),
    glance,
    choices: asked === null || step !== 'design' ? null : questionsOf(asked),
  };
}

export interface MergeBrief {
  /** 이 화면에서 병합할 수 없는 이유. 되면 null */
  readonly blocked: string | null;
  readonly checks: readonly { readonly name: string; readonly state: 'ok' | 'wait' | 'fail'; readonly detail: string | null }[];
}

const MERGE_STATES: Readonly<Record<string, string>> = {
  BLOCKED: 'GitHub의 보호 규칙에 막혀 있습니다.',
  DIRTY: '충돌이 있어 병합할 수 없습니다.',
};

/** 병합 전에 볼 것. 앞 커밋의 결과가 지금 것처럼 보이지 않게, 지금 head 의 것만 쓴다 */
export function mergeOf(s: Pick<DevSession, 'headSha' | 'ciDetail' | 'mergeGate'>): MergeBrief {
  const ci = ofHead<{ mergeState?: unknown; checks?: unknown }>(s.ciDetail, s.headSha);
  const gate = ofHead<{ items?: unknown }>(s.mergeGate, s.headSha);
  const checks: MergeBrief['checks'][number][] = list(ci?.checks).map((c) => ({
    name: String(c.name ?? 'CI'),
    state: c.outcome === 'pass' ? 'ok' : c.outcome === 'fail' ? 'fail' : 'wait',
    detail: c.outcome === 'pending' ? '확인 중' : null,
  }));
  // CI 는 위에 하나씩 있으므로 관문에서는 뺀다
  for (const g of list(gate?.items).filter((x) => x.key !== 'ci' || checks.length === 0)) {
    checks.push({
      name: String(g.name ?? g.key),
      state: g.ok === true ? 'ok' : 'wait',
      detail: typeof g.detail === 'string' ? g.detail : null,
    });
  }
  const state = typeof ci?.mergeState === 'string' ? MERGE_STATES[ci.mergeState] : undefined;
  return {
    blocked: s.headSha === null || !SHA.test(s.headSha) ? '병합할 커밋을 확인하지 못했습니다.' : (state ?? null),
    checks: checks.sort((a, b) => Number(a.state === 'ok') - Number(b.state === 'ok')),
  };
}

function ofHead<T>(raw: string | null | undefined, head: string | null): T | null {
  try {
    const v = JSON.parse(raw ?? 'null') as (T & { readonly headSha?: unknown }) | null;
    return v !== null && typeof v === 'object' && v.headSha === head ? v : null;
  } catch {
    return null;
  }
}
const list = (v: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(v) ? v.filter((x) => typeof x === 'object' && x !== null) : [];

/** 병합 대기에 병합을 막는 리뷰 지적이 남았으면 알릴 글, 없으면 null. 마지막 리뷰만 본다. */
export function openReview(
  s: DevSession,
  reviews: readonly DevReview[] | undefined,
): { readonly title: string; readonly findings: readonly string[] } | null {
  if (s.state !== 'MERGE_WAIT' || reviews === undefined || reviews.length === 0) {
    return null;
  }
  const last = reviews.reduce((a, b) => (b.round > a.round ? b : a));
  const open = last.findings.filter((f) => f.inRange && f.severity === 'important');
  if (open.length === 0) {
    return null;
  }
  return {
    title:
      last.headSha === s.headSha
        ? `병합을 막는 리뷰 지적 ${open.length}건이 남아 있습니다. 병합하기 전에 확인해 주세요.`
        : `이전 커밋의 리뷰에 병합을 막는 지적 ${open.length}건이 있었고, 그 뒤의 커밋은 리뷰하지 않았습니다. 병합하기 전에 확인해 주세요.`,
    findings: open.map((f) => `${f.file}${f.line === null ? '' : `:${f.line}`} — ${clip(f.summary, 200)}`),
  };
}

/** 답이 받아들여졌는가. dev 는 받으면 「… 답변을 전달했습니다」라고 답한다(dev 화면 계약). */
export function replyDelivered(res: { readonly result?: unknown } | null): { readonly ok: boolean; readonly message: string } {
  const message = typeof res?.result === 'string' && res.result.trim() !== '' ? res.result.trim() : '알 수 없는 응답입니다.';
  return { ok: /전달했습니다/.test(message), message };
}

/** 이슈 한 줄에서 할 수 있는 것: 시작, 도는 세션 보기, 못 하는 이유 */
export function issueAction(
  list: Extract<OpenIssues, { readonly ok: true }>,
  issue: OpenIssue,
):
  | { readonly kind: 'start'; readonly again: boolean }
  | { readonly kind: 'open'; readonly sessionId: number }
  | { readonly kind: 'none'; readonly why: string } {
  if (issue.active === true && issue.sessionId !== undefined) {
    return { kind: 'open', sessionId: issue.sessionId };
  }
  if (list.archived) {
    return { kind: 'none', why: '보관한 저장소' };
  }
  if (!list.target) {
    return { kind: 'none', why: '추가하지 않은 프로젝트' };
  }
  return issue.blocked !== undefined ? { kind: 'none', why: issue.blocked } : { kind: 'start', again: issue.sessionId !== undefined };
}

/** 알림의 dev 화면 주소를 폰 화면으로 바꾼다. 폰에 없는 화면이면 null */
export function noticeHref(
  link: string | null,
  sessions: readonly Pick<DevSession, 'id' | 'projectPath' | 'issueNumber'>[],
): string | null {
  const [page, hash = ''] = (link ?? '').split('#');
  const q = new URLSearchParams(hash);
  const num = (key: string): string | null => (/^\d+$/.test(q.get(key) ?? '') ? q.get(key) : null);
  switch (page?.replace(/\.html$/, '')) {
    case '/agent': {
      if (num('p') !== null) {
        return href('dev', 'plan', num('p')!);
      }
      const ref = q.get('ref');
      const id =
        num('s') ??
        sessions.find((s) => `${s.projectPath}#${s.issueNumber}` === ref || `${repoName(s.projectPath)}#${s.issueNumber}` === ref)?.id;
      return id === undefined ? null : href('dev', 'session', id);
    }
    case '/plan':
      return num('p') === null ? '#/dev' : href('dev', 'plan', num('p')!);
    case '/home':
      return '#/dev';
    case '/research':
      return num('r') === null ? '#/dev/asks' : href('dev', 'ask', num('r')!);
    case '/workspace':
      return num('w') === null || num('t') === null ? '#/dev/spaces' : href('dev', 'space', num('w')!, num('t')!);
    default:
      return null;
  }
}

export const noticeTone = (level: string): Tone =>
  level === 'err' ? 'fail' : level === 'warn' || level === 'wait' ? 'wait' : level === 'ok' ? 'done' : 'muted';

export const OVERVIEW_PATH = '/api/agent/overview?limit=50';
export const ASKS_PATH = '/api/research?limit=30';
