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
  readonly createdAt: number;
}

const JOB_KINDS: Readonly<Record<string, string>> = {
  OVERVIEW: '개요 초안',
  ANALYZE: '논문 분석',
  COMPARE: '내 연구와 비교',
  SEARCH: '문헌 검색',
  CHAT: '대화(웹)',
  CHAT_RUN: '대화(실행)',
  EXP_PLAN: '실험 계획',
  EXP_RUN: '실험 실행',
  STATUS: '현황 정리',
  CLAIMS: '주장 후보',
  DIRECTION: '기준 문서 초안',
  H_MANAGER: 'Manager',
  H_WORK: '연구 작업',
  H_VERIFY: '검증',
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
  DONE: { label: '완료', tone: 'done' },
  FAILED: { label: '실패', tone: 'fail' },
  ABORTED: { label: '중단', tone: 'muted' },
};
const TASK_ENDS = new Set(['MERGED', 'NO_CHANGES', 'ESCALATED', 'FAILED', 'CANCELLED']);

export const researchJobKind = (k: string): string => JOB_KINDS[k] ?? k;
export const roleName = (r: string): string => ROLES[r] ?? r;
export const experimentStatus = (s: string): { readonly label: string; readonly tone: Tone } =>
  EXPERIMENTS[s] ?? { label: s, tone: 'muted' };
export const experimentTitle = (e: Pick<Experiment, 'no' | 'title'>): string => `실험 ${String(e.no).padStart(2, '0')}: ${e.title}`;
export const taskLive = (s: string): boolean => !TASK_ENDS.has(s);

export function taskTone(state: string): Tone {
  switch (state) {
    case 'MERGED':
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

/** 홈에서 볼 프로젝트 수(새것부터) */
export const HOME_PROJECTS_MAX = 6;
const JOBS_PER_PROJECT = 8;
/** 홈의 최근 작업에서 빼는 종류: 화면에서 주고받는 대화와 연구실의 역할 차례 */
const CHAT_LIKE = new Set(['CHAT', 'CHAT_RUN', 'H_MANAGER', 'H_WORK', 'H_VERIFY']);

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
  const read = [...projects].sort((a, b) => b.id - a.id).slice(0, HOME_PROJECTS_MAX);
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
          label: '연구실 승인',
          tone: 'wait',
          href: href('research', p.id, 'lab'),
          at: a.createdAt,
        });
      }
    }),
  );
  const live = active.jobs.map((j) => jobItem(j, (j.projectId === null ? undefined : names.get(j.projectId)) ?? '연구'));
  return { todo, live, recent };
}
