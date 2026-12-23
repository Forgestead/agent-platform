import type { PeerFinder } from '../peers.ts';
import { readOptionalJson, readProductJson } from './product-read.ts';
import type { WaitingItem, WaitingSource } from './watcher.ts';

/**
 * research, video 의 끝난 작업을 알림 거리로 읽는다. 감시는 새로 보인 (작업 id, 상태)만 알리므로, 여기서는 최근 끝난
 * 작업 목록을 그대로 돌려준다. 사람의 확인을 기다리게 되는 작업(research 실험 계획, video 단계 판)은 따로 표시한다.
 *
 * - 중단(`ABORTED`)은 사람이 한 일이라 알리지 않는다. 줄에 있거나 도는 작업도 아직 알리지 않는다.
 * - research 의 대화(`CHAT`, `CHAT_RUN`), video 의 채팅(고친 것이 없을 때), 연구실 Manager 는 화면에서 주고받는 일이라 알리지 않는다. 연구실의 역할 작업
 *   (`H_*`)은 차례가 많아 하나하나 알리지 않고, 연구실 작업의 끝과 승인 요청만 알린다({@link labItems}).
 */

/** 작업 응답에서 쓰는 칸(research `server/src/api/views.ts`, video `server/src/api/types.ts` 의 `JobView`) */
export interface JobShape {
  readonly id?: unknown;
  readonly kind?: unknown;
  readonly status?: unknown;
  /** video 채팅이면 `changes` 에 고친 것이 있다 */
  readonly result?: unknown;
}

/** 실험 계획이 나와 승인을 기다린다(research) */
export const PLAN_READY = 'PLAN_READY';
/** 단계 판이 나와 승인을 기다린다(video) */
export const REVIEW_READY = 'REVIEW_READY';

const FINISHED = new Set(['DONE', 'FAILED']);
const RESEARCH_SILENT_KINDS = new Set(['CHAT', 'CHAT_RUN', 'H_MANAGER', 'H_WORK', 'H_VERIFY']);
/** video 에서 판을 만드는 작업(끝나면 승인 대기). `MATERIAL`(자료 분석)은 판을 만들지 않는다 */
const VIDEO_STAGE_KINDS = new Set(['PLAN', 'SCRIPT', 'SCENES', 'REVISE']);

/** research 프로젝트 몇 개까지 볼지(id 가 큰 것부터) */
export const RESEARCH_PROJECTS_MAX = 30;
/** 프로젝트마다 최근 작업 몇 개를 볼지 */
export const RESEARCH_JOBS_PER_PROJECT = 20;
export const VIDEO_JOBS_PATH = '/api/jobs?limit=50';

export function researchItems(jobs: readonly JobShape[]): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const j of jobs) {
    if (typeof j.id !== 'number' || typeof j.kind !== 'string' || typeof j.status !== 'string') {
      continue;
    }
    if (!FINISHED.has(j.status) || RESEARCH_SILENT_KINDS.has(j.kind)) {
      continue;
    }
    const state = j.kind === 'EXP_PLAN' && j.status === 'DONE' ? PLAN_READY : j.status;
    out.push({ platform: 'research', id: j.id, state });
  }
  return out;
}

/** 연구실 작업의 끝 상태(research `api/harness.ts` 의 `TASK_STATES`). 취소와 바뀐 것 없음은 알리지 않는다 */
const LAB_STATES: Readonly<Record<string, string>> = { MERGED: 'LAB_DONE', FAILED: 'LAB_FAILED', ESCALATED: 'LAB_ESCALATED' };

interface LabRow {
  readonly id?: unknown;
  readonly state?: unknown;
}

export function labItems(tasks: readonly LabRow[], approvals: readonly LabRow[]): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const t of tasks) {
    const state = typeof t.state === 'string' ? LAB_STATES[t.state] : undefined;
    if (typeof t.id === 'number' && state !== undefined) {
      out.push({ platform: 'research', id: t.id, state });
    }
  }
  for (const a of approvals) {
    if (typeof a.id === 'number' && a.state === 'PENDING') {
      out.push({ platform: 'research', id: a.id, state: 'LAB_APPROVAL' });
    }
  }
  return out;
}

function hasChanges(result: unknown): boolean {
  const changes = (result as { readonly changes?: unknown } | null | undefined)?.changes;
  return Array.isArray(changes) && changes.length > 0;
}

export function videoItems(jobs: readonly JobShape[]): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const j of jobs) {
    if (typeof j.id !== 'number' || typeof j.kind !== 'string' || typeof j.status !== 'string' || !FINISHED.has(j.status)) {
      continue;
    }
    // 채팅의 답은 알리지 않고, 채팅이 고친 판이 승인을 기다릴 때만 알린다
    if (j.kind === 'CHAT' && !(j.status === 'DONE' && hasChanges(j.result))) {
      continue;
    }
    const state = (j.kind === 'CHAT' || VIDEO_STAGE_KINDS.has(j.kind)) && j.status === 'DONE' ? REVIEW_READY : j.status;
    out.push({ platform: 'video', id: j.id, state });
  }
  return out;
}

/** research: 프로젝트 목록(`GET /api/projects`) 뒤 프로젝트마다 `GET /api/projects/:id/jobs` */
export class ResearchJobSource implements WaitingSource {
  readonly platform = 'research' as const;
  readonly #peers: PeerFinder;

  constructor(peers: PeerFinder) {
    this.#peers = peers;
  }

  async waiting(): Promise<readonly WaitingItem[] | null> {
    const projects = await readProductJson<readonly { readonly id?: unknown }[]>(this.#peers, 'research', '/api/projects');
    if (projects === null) {
      return null;
    }
    const ids = (Array.isArray(projects) ? projects : [])
      .map((p) => p.id)
      .filter((id): id is number => typeof id === 'number' && Number.isSafeInteger(id))
      .sort((a, b) => b - a)
      .slice(0, RESEARCH_PROJECTS_MAX);
    const jobs: JobShape[] = [];
    const lab: WaitingItem[] = [];
    for (const id of ids) {
      const list = await readProductJson<readonly JobShape[]>(
        this.#peers,
        'research',
        `/api/projects/${id}/jobs?limit=${RESEARCH_JOBS_PER_PROJECT}`,
      );
      const tasks = await readOptionalJson<readonly LabRow[]>(this.#peers, 'research', `/api/projects/${id}/harness/tasks`, []);
      const approvals = await readOptionalJson<readonly LabRow[]>(this.#peers, 'research', `/api/projects/${id}/harness/approvals`, []);
      if (list === null || tasks === null || approvals === null) {
        // 도중에 꺼졌다. 반쪽 목록으로 비교하지 않는다
        return null;
      }
      if (Array.isArray(list)) {
        jobs.push(...list);
      }
      lab.push(...labItems(Array.isArray(tasks) ? tasks : [], Array.isArray(approvals) ? approvals : []));
    }
    return [...researchItems(jobs), ...lab];
  }
}

/** video: 전체 작업 목록(`GET /api/jobs`, 새것부터) */
export class VideoJobSource implements WaitingSource {
  readonly platform = 'video' as const;
  readonly #peers: PeerFinder;

  constructor(peers: PeerFinder) {
    this.#peers = peers;
  }

  async waiting(): Promise<readonly WaitingItem[] | null> {
    const jobs = await readProductJson<readonly JobShape[]>(this.#peers, 'video', VIDEO_JOBS_PATH);
    return jobs === null ? null : videoItems(Array.isArray(jobs) ? jobs : []);
  }
}
