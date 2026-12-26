import { clip, isLive, jobStatus, type Tone } from './format.ts';
import type { Get, HomeItem, HomeView } from './home.ts';
import { href } from './route.ts';

/** research 의 응답에서 쓰는 칸과 계산. 모양은 research `server/src/api/`(views, harness, research)를 따른다. */

export interface ResearchProject {
  readonly id: number;
  readonly name: string;
  readonly stage: string;
  readonly question: string | null;
  readonly missing: boolean;
  /** 닫은 연구(0.26.0 부터). */
  readonly closed?: { readonly as: string } | null;
}
/** 닫은 연구의 표시. 열려 있으면 null. */
export function closedLabel(p: Pick<ResearchProject, 'closed'>): string | null {
  return p.closed == null ? null : p.closed.as === 'SUBMITTED' ? '투고 완료' : '그만둠';
}
export interface ResearchJob {
  readonly id: number;
  readonly projectId: number | null;
  readonly kind: string;
  readonly title: string;
  readonly experimentId: number | null;
  readonly status: string;
  readonly error: string | null;
  readonly answer: string | null;
  readonly createdAt: number;
  readonly finishedAt: number | null;
}
export interface Experiment {
  readonly id: number;
  readonly no: number;
  readonly title: string;
  readonly hypothesis: string;
  readonly plan: {
    readonly steps: readonly string[];
    readonly commands: readonly string[];
    readonly metrics: readonly string[];
    readonly estimatedMinutes: number;
  };
  readonly status: string;
  readonly metrics: readonly { readonly name: string; readonly value: number; readonly unit: string | null }[];
  readonly conclusion: string | null;
  readonly runJobId: number | null;
  readonly createdAt: number;
}
export type ChatMode = 'RUN' | 'WEB';
export interface ChatTurn {
  readonly jobId: number;
  readonly mode: ChatMode;
  readonly message: string;
  readonly status: string;
  readonly answer: string | null;
  readonly error: string | null;
  readonly createdAt: number;
}
export interface LabStatus {
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly budgetLeft: number;
  readonly managerBusy: boolean;
}
export interface LabMessage {
  readonly id: number;
  readonly author: 'user' | 'manager' | 'system';
  readonly text: string;
  readonly createdAt: number;
}
export interface LabTask {
  readonly id: number;
  readonly role: string;
  readonly title: string;
  readonly goal: string;
  readonly acceptance: string;
  readonly state: string;
  readonly stateLabel: string;
  /** 지금 서 있는 단계와 색, 한 줄 설명. 0.20.0 보다 옛 연구 플랫폼은 주지 않는다. */
  readonly step?: number | null;
  readonly tone?: string;
  readonly note?: string;
  readonly iteration: number;
  readonly submission: { readonly summary: string; readonly files: readonly string[]; readonly notes: string } | null;
  readonly prUrl: string | null;
  readonly error: string | null;
  readonly updatedAt: number;
}
export interface LabReport {
  readonly id: number;
  readonly iteration: number;
  readonly verdict: 'pass' | 'fail';
  readonly summary: string;
  readonly issues: readonly { readonly id: string; readonly file: string; readonly observed: string; readonly request: string }[];
}
export interface LabRun {
  readonly id: number;
  readonly taskId: number | null;
  readonly profile: string;
  readonly state: string;
  readonly stateLabel: string;
  /** 검증 표시와 맡은 작업의 제목(0.20.0 부터). */
  readonly check?: { readonly label: string; readonly tone: string } | null;
  readonly taskTitle?: string | null;
  readonly done: number;
  readonly total: number | null;
  readonly error: string | null;
  readonly startedAt: number;
}
export interface LabTaskDetail {
  readonly task: LabTask;
  readonly reports: readonly LabReport[];
  readonly runs: readonly LabRun[];
}
export interface LabApproval {
  readonly id: number;
  readonly kindLabel: string;
  readonly title: string;
  readonly reason: string;
  readonly proposal: string;
  readonly state: string;
  readonly comment: string | null;
  /** 고를 것이 있는 결정(0.25.0 부터). 없으면 승인과 거절만 있다. */
  readonly options?: readonly { readonly label: string; readonly effect: string }[];
  /** 정하기 전에 볼 자료(0.26.0 부터). */
  readonly briefState?: string | null;
  readonly brief?: {
    readonly plain: string;
    readonly why: string;
    readonly weakest: string;
    readonly questions: readonly string[];
  } | null;
  readonly createdAt: number;
}
/** 마지막으로 본 뒤에 바뀐 것(0.26.0 부터). */
export interface LabRecap {
  readonly days: number;
  readonly claims: readonly {
    readonly id: string;
    readonly title: string;
    readonly from: string | null;
    readonly to: string;
  }[];
  readonly tasks: readonly { readonly id: number; readonly title: string; readonly label: string }[];
  readonly runs: { readonly done: number; readonly failed: number };
  readonly decisions: readonly { readonly id: number }[];
  readonly findings: readonly string[];
  readonly papers: number;
}
const STANDINGS: Readonly<Record<string, string>> = { SUPPORTED: '근거 있음', REFUTED: '반대 결과', MIXED: '엇갈림', OPEN: '아직 모름' };
/** 폰에 보일 몇 줄. 처지가 바뀐 주장, 수, 새로 알게 된 것 차례. */
export function recapLines(r: LabRecap): string[] {
  const moved = r.claims
    .filter((c) => c.from !== c.to)
    .map((c) => `${c.id} ${c.title}: ${c.from === null ? '' : `${STANDINGS[c.from] ?? c.from}에서 `}${STANDINGS[c.to] ?? c.to}`);
  const counts: [number, string][] = [
    [r.tasks.length, '작업'],
    [r.runs.done, '실험 완료'],
    [r.runs.failed, '실험 실패'],
    [r.decisions.length, '결정'],
  ];
  const n = counts.filter(([x]) => x > 0).map(([x, label]) => `${label} ${x}건`);
  const line = [...n, ...(r.papers > 0 ? [`새 문헌 ${r.papers}편`] : [])].join(', ');
  return [...moved, ...(line === '' ? [] : [line]), ...r.findings.slice(0, 3)];
}
/** 자동 진행(0.25.0 부터). */
export interface LabRound {
  readonly state: string;
  readonly reason: string;
  readonly tasks: readonly { readonly id: number; readonly title: string }[];
}
export interface LabLoop {
  readonly mode: string;
  readonly dailyRounds: number;
  readonly usedToday: number;
  readonly current: LabRound | null;
  readonly hold: { readonly text: string } | null;
  readonly next: readonly string[];
  readonly activeRuns: number;
}
/** 자동 진행의 상태 배지. */
export function loopBadge(l: Pick<LabLoop, 'mode' | 'current' | 'hold'>): { readonly label: string; readonly tone: Tone } {
  if (l.mode === 'PAUSED') {
    return { label: '일시정지', tone: 'wait' };
  }
  return l.mode === 'OFF'
    ? { label: '꺼짐', tone: 'muted' }
    : l.current === null && l.hold !== null
      ? { label: '대기 중', tone: 'muted' }
      : { label: '진행 중', tone: 'run' };
}

export interface Handoff {
  readonly id: number;
  readonly title: string;
  readonly brief: string;
  readonly reason: string;
  readonly state: 'SUGGESTED' | 'SENT' | 'KEPT';
  readonly sentText: string | null;
}
/** 대화 화면의 한 줄기(`/flow`). 종류마다 그 칸 하나가 있다. */
export interface FlowItem {
  readonly type: string;
  readonly key: string;
  readonly turn?: ChatTurn;
  readonly handoff?: Handoff | null;
  readonly message?: LabMessage;
  readonly task?: LabTask;
  readonly notes?: readonly LabMessage[];
}
export interface Flow {
  readonly items: readonly FlowItem[];
}

/** 대화 차례만 있는 옛 응답을 흐름으로(0.20.0 보다 옛 연구 플랫폼). */
export function turnsAsFlow(turns: readonly ChatTurn[]): Flow {
  return { items: turns.map((turn) => ({ type: 'turn', key: `turn-${turn.jobId}`, turn, handoff: null })) };
}

export type ProjectTab = 'overview' | 'experiments' | 'chat';
/** 주소의 탭. 없앤 「작업」(`jobs`)과 「연구실」(`lab`)은 현황으로 연다: 이미 나간 알림이 그 주소를 갖고 있다. */
export function projectTab(name: string | undefined): ProjectTab {
  return name === 'experiments' || name === 'chat' ? name : 'overview';
}

const JOB_KINDS: Readonly<Record<string, string>> = {
  OVERVIEW: '개요 초안',
  ANALYZE: '논문 분석',
  COMPARE: '내 연구와 비교',
  VERIFY: '원문 검증',
  CLAIM_CHECK: '방향 점검',
  SEARCH: '문헌 검색',
  CHAT: '대화(웹)',
  CHAT_RUN: '대화(실행)',
  EXP_PLAN: '실험 계획',
  EXP_RUN: '실험 실행',
  EXP_VERIFY: '실험 검증',
  STATUS: '현황 정리',
  CLAIMS: '주장 후보',
  DIRECTION: '기준 문서 초안',
  H_MANAGER: '다음 할 일 정하기',
  H_WORK: '연구 작업',
  H_VERIFY: '검증',
  H_AUDIT: '진행 점검',
  H_PAPER: '원고 점검',
  H_SUBMIT: '투고 준비',
  H_REPLY: '심사 대응',
  H_OBJECT: '반대 검토',
};
const ROLES: Readonly<Record<string, string>> = {
  researcher: '연구',
  literature: '문헌',
  experiment: '실험',
  analysis: '분석',
  writer: '원고',
};
const EXPERIMENTS: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  PLANNED: { label: '승인 대기', tone: 'wait' },
  APPROVED: { label: '승인됨', tone: 'run' },
  RUNNING: { label: '실행 중', tone: 'run' },
  DONE: { label: '완료', tone: 'muted' },
  FAILED: { label: '실패', tone: 'fail' },
  ABORTED: { label: '중단', tone: 'muted' },
};
const TASK_ENDS = new Set(['MERGED', 'NO_CHANGES', 'CONCLUDED', 'ESCALATED', 'FAILED', 'CANCELLED']);

export const researchJobKind = (k: string): string => JOB_KINDS[k] ?? k;
export const roleName = (r: string): string => ROLES[r] ?? r;
export const experimentStatus = (s: string): { readonly label: string; readonly tone: Tone } =>
  EXPERIMENTS[s] ?? { label: s, tone: 'muted' };
export const experimentTitle = (e: Pick<Experiment, 'no' | 'title'>): string => `실험 ${String(e.no).padStart(2, '0')}: ${e.title}`;
export const taskLive = (s: string): boolean => !TASK_ENDS.has(s);

export function taskTone(state: string): Tone {
  switch (state) {
    case 'MERGED':
    case 'CONCLUDED':
      return 'done';
    case 'FAILED':
      return 'fail';
    case 'ESCALATED':
    case 'AWAITING_APPROVAL':
      return 'wait';
    case 'NO_CHANGES':
    case 'CANCELLED':
      return 'muted';
    default:
      return 'run';
  }
}

/** 작업이 지나는 네 단계(연구의 `TASK_STEPS`). */
export const TASK_STEPS = ['작업', '검증', 'PR', '반영'] as const;
/** 단계마다의 색. 지난 단계와 마지막 단계는 끝난 것이다. */
export function stepTones(step: number, state: string): Tone[] {
  return TASK_STEPS.map((_, i) =>
    i < step || (i === step && i === TASK_STEPS.length - 1) ? 'done' : i > step ? 'muted' : taskTone(state) === 'wait' ? 'wait' : 'run',
  );
}
/** 작업 배지의 색. 「검증 통과」는 병합 전에도 초록이다(연구가 준 색을 따른다). */
export const taskBadge = (t: Pick<LabTask, 'state' | 'tone'>): Tone => (t.tone === 'ok' ? 'done' : taskTone(t.state));

/** 에이전트 실험의 배지. 끝난 실행은 검증 표시를, 옛 연구 플랫폼이거나 그 밖에는 실행 상태를 보인다. */
export function runBadge(r: Pick<LabRun, 'state' | 'stateLabel' | 'check'>): { readonly label: string; readonly tone: Tone } {
  if (r.check != null) {
    return { label: r.check.label, tone: r.check.tone === 'ok' ? 'done' : r.check.tone === 'busy' ? 'run' : 'muted' };
  }
  return { label: r.stateLabel, tone: r.state === 'FAILED' ? 'fail' : r.state === 'STARTING' || r.state === 'RUNNING' ? 'run' : 'muted' };
}

/** 홈에서 볼 프로젝트 수(새것부터) */
export const HOME_PROJECTS_MAX = 6;
const JOBS_PER_PROJECT = 8;
/** 홈의 최근 작업에서 빼는 종류: 화면에서 주고받는 대화와 에이전트의 역할 차례 */
const CHAT_LIKE = new Set(['CHAT', 'CHAT_RUN', 'H_MANAGER', 'H_WORK', 'H_VERIFY', 'H_AUDIT', 'H_PAPER', 'H_SUBMIT', 'H_REPLY', 'H_OBJECT']);

/** 작업 이름. 이름 앞의 종류(「실험 실행: 」)는 화면이 따로 보이므로 뺀다 */
export function jobTitle(j: Pick<ResearchJob, 'kind' | 'title'>): string {
  const kind = `${researchJobKind(j.kind)}: `;
  return (j.title.startsWith(kind) ? j.title.slice(kind.length) : j.title).trim() || researchJobKind(j.kind);
}

export function jobItem(j: ResearchJob, project: string): HomeItem {
  return {
    platform: 'research',
    key: `j${j.id}`,
    title: clip(jobTitle(j), 80),
    meta: project === '' ? researchJobKind(j.kind) : `${researchJobKind(j.kind)}, ${project}`,
    ...jobStatus(j.status),
    href: href('research', 'job', j.id),
    at: j.finishedAt ?? j.createdAt,
  };
}

export async function loadResearchHome(get: Get): Promise<HomeView> {
  const [projects, active] = await Promise.all([
    get<readonly ResearchProject[]>('/api/projects'),
    get<{ readonly jobs: readonly ResearchJob[] }>('/api/jobs/active'),
  ]);
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const recent: HomeItem[] = [];
  const todo: HomeItem[] = [];
  const read = projects
    .filter((p) => closedLabel(p) === null)
    .sort((a, b) => b.id - a.id)
    .slice(0, HOME_PROJECTS_MAX);
  await Promise.all(
    read.map(async (p) => {
      const [jobs, experiments, approvals] = await Promise.all([
        get<readonly ResearchJob[]>(`/api/projects/${p.id}/jobs?limit=${JOBS_PER_PROJECT}`),
        get<readonly Experiment[]>(`/api/projects/${p.id}/experiments`),
        get<readonly LabApproval[]>(`/api/projects/${p.id}/harness/approvals`).catch(() => []),
      ]);
      recent.push(...jobs.filter((j) => !isLive(j.status) && !CHAT_LIKE.has(j.kind)).map((j) => jobItem(j, p.name)));
      for (const e of experiments.filter((x) => x.status === 'PLANNED')) {
        todo.push({
          platform: 'research',
          key: `e${e.id}`,
          title: experimentTitle(e),
          meta: p.name,
          label: '실험 승인',
          tone: 'wait',
          href: href('research', p.id, 'experiments'),
          at: e.createdAt,
        });
      }
      for (const a of approvals.filter((x) => x.state === 'PENDING')) {
        todo.push({
          platform: 'research',
          key: `p${a.id}`,
          title: a.title,
          meta: `${p.name}, ${a.kindLabel}`,
          label: '결정 필요',
          tone: 'wait',
          href: href('research', p.id),
          at: a.createdAt,
        });
      }
    }),
  );
  const live = active.jobs.map((j) => jobItem(j, (j.projectId === null ? undefined : names.get(j.projectId)) ?? '연구'));
  return { todo, live, recent };
}
