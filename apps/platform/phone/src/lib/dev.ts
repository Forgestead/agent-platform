import { clip, msOf, type Tone } from './format.ts';
import type { Get, HomeItem, HomeView } from './home.ts';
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
    /** 첨부한 사진의 이름(쉼표 구분). 작업 공간은 dev 3.17.0 부터 준다 */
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

/** 질의와 작업 공간 대화의 상태 */
export function askState(state: string): { readonly label: string; readonly tone: Tone } {
  switch (state) {
    case 'DONE':
      return { label: '답함', tone: 'done' };
    case 'FAILED':
      return { label: '실패', tone: 'fail' };
    case 'ABORTED':
      return { label: '중단', tone: 'muted' };
    case 'NEW':
      return { label: '대기 중', tone: 'run' };
    default:
      return { label: '답하는 중', tone: 'run' };
  }
}

export type SessionAction = 'proceed' | 'merge';

/** 확인 대기 세션에서 볼 글과 누를 단추. 병합은 화면이 보여 준 head(40자)가 있을 때만 둔다. */
export function confirmOf(s: DevSession): { readonly text: string | null; readonly action: SessionAction | null } | null {
  if (!s.waiting || !WAITS.has(s.state)) {
    return null;
  }
  if (s.state === 'MERGE_WAIT') {
    return { text: s.waitReason, action: s.headSha !== null && SHA.test(s.headSha) ? 'merge' : null };
  }
  return { text: s.state === 'DESIGN_WAIT' ? s.designText : s.changeSummary, action: 'proceed' };
}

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
    return { kind: 'none', why: '대상 저장소가 아님' };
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
      const ref = q.get('ref');
      const id =
        num('s') ??
        sessions.find((s) => `${s.projectPath}#${s.issueNumber}` === ref || `${repoName(s.projectPath)}#${s.issueNumber}` === ref)?.id;
      return id === undefined ? null : href('dev', 'session', id);
    }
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

export function devHomeView(ov: DevOverview, asks: AskList | null, spaces: WorkspaceList | null): HomeView {
  const todo: HomeItem[] = [];
  const live: HomeItem[] = [];
  const recent: HomeItem[] = [];
  const busy = new Set(ov.busyIds);
  for (const s of ov.sessions) {
    const item: HomeItem = {
      platform: 'dev',
      key: `s${s.id}`,
      title: s.issueTitle ?? sessionRef(s),
      meta: sessionRef(s),
      label: stateName(s.state),
      tone: stateTone(s.state),
      href: href('dev', 'session', s.id),
      at: msOf(s.updatedAt) ?? 0,
    };
    if (s.waiting && !busy.has(s.id)) {
      todo.push(item);
    } else {
      (s.active ? live : recent).push(item);
    }
  }
  for (const t of asks?.threads ?? []) {
    const st = askState(t.state);
    const item: HomeItem = {
      platform: 'dev',
      key: `a${t.id}`,
      title: clip(t.question, 80),
      meta: '질의',
      ...st,
      href: href('dev', 'ask', t.id),
      at: msOf(t.updatedAt) ?? 0,
    };
    (st.tone === 'run' ? live : recent).push(item);
  }
  for (const w of spaces?.enabled === true ? spaces.workspaces : []) {
    if (w.waiting > 0 || w.runningThread !== null) {
      const item: HomeItem = {
        platform: 'dev',
        key: `w${w.id}`,
        title: w.name,
        meta: '작업 공간',
        label: w.waiting > 0 ? `실행 확인 ${w.waiting}건` : '답하는 중',
        tone: w.waiting > 0 ? 'wait' : 'run',
        href: w.runningThread === null ? href('dev', 'space', w.id) : href('dev', 'space', w.id, w.runningThread),
        at: Number.MAX_SAFE_INTEGER,
      };
      (w.waiting > 0 ? todo : live).push(item);
    }
  }
  return { todo, live, recent };
}

export async function loadDevHome(get: Get): Promise<HomeView> {
  const [ov, asks, spaces] = await Promise.all([
    get<DevOverview>(OVERVIEW_PATH),
    get<AskList>(ASKS_PATH).catch(() => null),
    get<WorkspaceList>('/api/workspaces').catch(() => null),
  ]);
  return devHomeView(ov, asks, spaces);
}
