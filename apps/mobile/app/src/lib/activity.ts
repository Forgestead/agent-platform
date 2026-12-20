/**
 * research, video 의 작업 화면(`src/app/activity.tsx`)에 필요한 계산. 화면은 이 결과만 그린다.
 * 응답 모양은 research `server/src/api/views.ts`(`ProjectView`, `JobView`, `ExperimentView`), video
 * `server/src/api/types.ts`(`ProjectSummary`, `JobView`)에서 쓰는 칸만 적었다. 라벨은 두 제품의 `JOB_KIND_LABELS` 와 같다.
 */

export type ActivityPlatform = 'research' | 'video';

export interface ActivityProject {
  readonly id: number;
  readonly name: string;
}

export interface ActivityJob {
  readonly id: number;
  readonly projectId: number | null;
  readonly kind: string;
  readonly title: string;
  readonly status: string;
  readonly error: string | null;
  readonly createdAt: number;
  readonly finishedAt: number | null;
}

export interface ActivityExperiment {
  readonly id: number;
  readonly no: number;
  readonly title: string;
  readonly hypothesis: string;
  readonly status: string;
}

/** 읽기 하나. 화면은 허브 클라이언트로, 시험은 표로 답한다 */
export type ActivityGet = (apiPath: string) => Promise<unknown>;

export type Tone = 'run' | 'confirm' | 'done' | 'fail' | 'muted';

export interface ActivityRow {
  readonly id: number;
  readonly title: string;
  /** 「프로젝트 이름, 작업 종류」 */
  readonly meta: string;
  readonly statusLabel: string;
  readonly tone: Tone;
  /** 다음에 할 일 안내(승인은 PC 화면에서 등) */
  readonly hint: string | null;
  /** 줄에 있거나 도는 작업(중단할 수 있다) */
  readonly abortable: boolean;
}

export interface ConfirmExperiment {
  readonly id: number;
  /** 「실험 03: 제목」 */
  readonly title: string;
  readonly project: string;
  readonly hypothesis: string;
}

export interface ActivityView {
  readonly rows: readonly ActivityRow[];
  /** research 의 승인 대기 실험(video 는 늘 빈 목록) */
  readonly experiments: readonly ConfirmExperiment[];
}

const KIND_LABELS: Readonly<Record<ActivityPlatform, Readonly<Record<string, string>>>> = {
  research: {
    OVERVIEW: '개요 초안',
    ANALYZE: '논문 분석',
    COMPARE: '내 연구와 비교',
    SEARCH: '문헌 검색',
    CHAT: '대화(웹)',
    CHAT_RUN: '대화(실행)',
    EXP_PLAN: '실험 계획',
    EXP_RUN: '실험 실행',
    STATUS: '현황 정리',
  },
  video: {
    MATERIAL: '자료 분석',
    PLAN: '기획',
    SCRIPT: '대본',
    SCENES: '장면',
    REVISE: '다시 하기',
  },
};

const STATUS: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  QUEUED: { label: '줄 섬', tone: 'run' },
  RUNNING: { label: '도는 중', tone: 'run' },
  DONE: { label: '완료', tone: 'done' },
  FAILED: { label: '실패', tone: 'fail' },
  ABORTED: { label: '중단', tone: 'muted' },
};

/** video 에서 판을 만드는 작업 */
const VIDEO_STAGE_KINDS = new Set(['PLAN', 'SCRIPT', 'SCENES', 'REVISE']);
const ACTIVE = new Set(['QUEUED', 'RUNNING']);

/** research 에서 볼 프로젝트 수(id 가 큰 것부터)와 프로젝트마다 작업 수 */
export const RESEARCH_PROJECTS_MAX = 10;
export const RESEARCH_JOBS_PER_PROJECT = 10;
export const VIDEO_JOBS_PATH = '/api/jobs?limit=50';
export const ROWS_MAX = 50;
const TEXT_MAX = 300;

export function activityRows(platform: ActivityPlatform, projects: readonly ActivityProject[], jobs: readonly ActivityJob[]): ActivityRow[] {
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const seen = new Set<number>();
  const sorted = jobs
    .filter((j) => {
      if (seen.has(j.id)) {
        return false;
      }
      seen.add(j.id);
      return true;
    })
    .sort((a, b) => {
      const act = Number(ACTIVE.has(b.status)) - Number(ACTIVE.has(a.status));
      return act !== 0 ? act : (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt);
    })
    .slice(0, ROWS_MAX);
  return sorted.map((j) => {
    const st = STATUS[j.status] ?? { label: j.status, tone: 'muted' as const };
    const kind = KIND_LABELS[platform][j.kind] ?? j.kind;
    const project = j.projectId === null ? null : (names.get(j.projectId) ?? `프로젝트 #${j.projectId}`);
    let hint: string | null = null;
    let tone = st.tone;
    if (j.status === 'FAILED' && j.error !== null && j.error.trim() !== '') {
      hint = clip(j.error);
    } else if (platform === 'video' && j.status === 'DONE' && VIDEO_STAGE_KINDS.has(j.kind)) {
      hint = 'PC 화면에서 판을 보고 승인하거나 피드백하세요.';
      tone = 'confirm';
    }
    return {
      id: j.id,
      title: j.title.trim() === '' ? kind : j.title,
      meta: project === null ? kind : `${project}, ${kind}`,
      statusLabel: st.label,
      tone,
      hint,
      abortable: ACTIVE.has(j.status),
    };
  });
}

/** 승인 대기(`PLANNED`) 실험 */
export function confirmExperiments(project: string, experiments: readonly ActivityExperiment[]): ConfirmExperiment[] {
  return experiments
    .filter((e) => e.status === 'PLANNED')
    .map((e) => ({ id: e.id, title: `실험 ${String(e.no).padStart(2, '0')}: ${e.title}`, project, hypothesis: clip(e.hypothesis) }));
}

/**
 * 화면 한 번에 필요한 것을 읽는다. research 는 프로젝트 목록 뒤 프로젝트마다 작업과 실험을, video 는 프로젝트 목록과
 * 전체 작업 목록을 읽는다.
 */
export async function loadActivity(platform: ActivityPlatform, get: ActivityGet): Promise<ActivityView> {
  const projects = asArray(await get('/api/projects'))
    .map((p) => p as { id?: unknown; name?: unknown })
    .filter((p): p is ActivityProject => typeof p.id === 'number' && typeof p.name === 'string');
  if (platform === 'video') {
    const jobs = asArray(await get(VIDEO_JOBS_PATH)) as ActivityJob[];
    return { rows: activityRows('video', projects, jobs), experiments: [] };
  }
  const recent = [...projects].sort((a, b) => b.id - a.id).slice(0, RESEARCH_PROJECTS_MAX);
  const jobs: ActivityJob[] = [];
  const experiments: ConfirmExperiment[] = [];
  for (const p of recent) {
    jobs.push(...(asArray(await get(`/api/projects/${p.id}/jobs?limit=${RESEARCH_JOBS_PER_PROJECT}`)) as ActivityJob[]));
    experiments.push(...confirmExperiments(p.name, asArray(await get(`/api/projects/${p.id}/experiments`)) as ActivityExperiment[]));
  }
  return { rows: activityRows('research', projects, jobs), experiments };
}

export function abortPath(jobId: number): string {
  return `/api/jobs/${jobId}/abort`;
}

/** research `{ aborted }`, video `{ ok, aborted }` */
export function abortOutcome(res: unknown): { readonly ok: boolean; readonly message: string } {
  const aborted = typeof res === 'object' && res !== null && (res as { aborted?: unknown }).aborted === true;
  return aborted ? { ok: true, message: '작업을 멈췄습니다.' } : { ok: false, message: '이미 끝났거나 멈출 수 없는 작업입니다.' };
}

export function approvePath(experimentId: number): string {
  return `/api/experiments/${experimentId}/approve`;
}

/** 승인하면 실행 작업(`JobView`)이 202 로 온다. 거절은 허브 클라이언트가 이유와 함께 던진다 */
export function approveOutcome(res: unknown): { readonly ok: boolean; readonly message: string } {
  const id = typeof res === 'object' && res !== null ? (res as { id?: unknown }).id : undefined;
  return typeof id === 'number'
    ? { ok: true, message: `실행 작업 #${id} 를 줄에 넣었습니다. PC 의 샌드박스에서 돕니다.` }
    : { ok: false, message: '알 수 없는 응답입니다.' };
}

function asArray(v: unknown): readonly unknown[] {
  return Array.isArray(v) ? v : [];
}

function clip(text: string): string {
  const t = text.trim();
  return t.length > TEXT_MAX ? `${t.slice(0, TEXT_MAX)}…` : t;
}
