import type { JobKind } from '@api/research.ts';
import type { ActiveJobsView, JobView, LiveMessage, ProjectView, QueueView, SystemView } from '@api/views.ts';
import { useSyncExternalStore } from 'react';

import { api, errorText } from './api.ts';
import { linkedProject, navigate, splitProject } from './router.ts';
import { KEYS, readText, writeText } from './storage.ts';

/**
 * 앱 전체 상태: 시스템 정보, 프로젝트 목록과 고른 프로젝트(localStorage 에 기억), 작업 줄(도는 것, 줄 선 것).
 * 작업 줄은 `job`·`queue` 실시간 알림이 올 때마다 `/api/jobs/active` 를 다시 읽어 맞춘다(디바운스).
 */
export interface AppState {
  readonly system: SystemView | null;
  /** null = 아직 읽는 중 */
  readonly projects: readonly ProjectView[] | null;
  readonly projectsError: string | null;
  readonly projectId: number | null;
  readonly queue: QueueView;
  readonly activeJobs: readonly JobView[];
  /** 작업 서랍 */
  readonly drawerOpen: boolean;
}

const listeners = new Set<() => void>();
let state: AppState = {
  system: null,
  projects: null,
  projectsError: null,
  projectId: savedProject(),
  queue: { running: null, queued: 0, pausedUntil: null, pauseReason: null },
  activeJobs: [],
  drawerOpen: false,
};

function savedProject(): number | null {
  if (linkedProject !== null) {
    return linkedProject;
  }
  const v = Number(readText(KEYS.project));
  return Number.isSafeInteger(v) && v > 0 ? v : null;
}

function set(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

/** 목록에 있는 프로젝트로 고른다(없으면 닫지 않은 첫 프로젝트). */
function settle(projects: readonly ProjectView[], want: number | null): number | null {
  if (want !== null && projects.some((p) => p.id === want)) {
    return want;
  }
  return (projects.find((p) => p.closed === null) ?? projects[0])?.id ?? null;
}

export const app = {
  snapshot: (): AppState => state,

  async loadSystem(): Promise<void> {
    try {
      set({ system: await api.system() });
    } catch {
      // 다음 연결 때 다시
    }
  },

  async loadProjects(select?: number): Promise<void> {
    try {
      const projects = await api.projects.list();
      const projectId = settle(projects, select ?? state.projectId);
      set({ projects, projectsError: null, projectId });
      writeText(KEYS.project, projectId === null ? null : String(projectId));
    } catch (e) {
      set({ projectsError: errorText(e), projects: state.projects ?? null });
    }
  },

  selectProject(id: number): void {
    if (id !== state.projectId) {
      set({ projectId: id });
      writeText(KEYS.project, String(id));
      // 다른 프로젝트는 처음부터 본다(폴더 없음 띠가 상단바 밑에 숨지 않게)
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0 });
      }
    }
  },

  /** 목록 안 프로젝트 하나를 바꿔 끼운다(설정 저장, 단계 바꾸기 응답). */
  putProject(p: ProjectView): void {
    if (state.projects !== null) {
      set({ projects: state.projects.map((x) => (x.id === p.id ? p : x)) });
    }
  },

  /** 작업 줄을 다시 읽는다. 읽었으면 true(못 읽으면 앞 목록을 그대로 두고 false). */
  async loadActive(): Promise<boolean> {
    try {
      const v: ActiveJobsView = await api.jobs.active();
      set({ queue: v.queue, activeJobs: v.jobs });
      return true;
    } catch {
      // 다음 알림이나 주기 조회 때 다시
      return false;
    }
  },

  setDrawer(open: boolean): void {
    set({ drawerOpen: open });
  },

  /** 실시간 메시지 반영: 줄 상태는 바로, 작업 목록은 다시 읽는다(디바운스). 프로젝트 기록이면 목록도 다시. */
  onLive(m: LiveMessage): void {
    if (m.type === 'queue') {
      set({ queue: m.status });
      scheduleActive();
    } else if (m.type === 'job') {
      // 목록에 있는 작업은 바로 바꿔 끼우고(상태, 시작 시각), 정확한 줄은 다시 읽어 맞춘다
      if (state.activeJobs.some((j) => j.id === m.job.id)) {
        set({ activeJobs: state.activeJobs.map((j) => (j.id === m.job.id ? m.job : j)) });
      }
      scheduleActive();
    } else if (
      m.type === 'record' &&
      (m.kind === 'project' || m.kind === 'stage' || m.kind === 'research-md' || m.kind === 'positioning')
    ) {
      scheduleProjects();
    }
  },
};

let activeTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleActive(): void {
  clearTimeout(activeTimer);
  activeTimer = setTimeout(() => void app.loadActive(), 350);
}

let projectsTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleProjects(): void {
  clearTimeout(projectsTimer);
  projectsTimer = setTimeout(() => void app.loadProjects(), 400);
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useApp<T>(pick: (s: AppState) => T): T {
  return useSyncExternalStore(
    subscribe,
    () => pick(state),
    () => pick(state),
  );
}

/** 고른 프로젝트(없으면 null). */
export function useProject(): ProjectView | null {
  const projects = useApp((s) => s.projects);
  const id = useApp((s) => s.projectId);
  return projects?.find((p) => p.id === id) ?? null;
}

/** 고른 프로젝트의 도는/줄 선 작업 중 그 종류의 것들. */
export function useActiveOf(projectId: number | null, kinds: readonly JobKind[]): readonly JobView[] {
  const jobs = useApp((s) => s.activeJobs);
  return projectId === null ? [] : jobs.filter((j) => j.projectId === projectId && (kinds as readonly string[]).includes(j.kind));
}

/** 알림처럼 프로젝트가 적힌 링크(`/experiments?project=2&id=5`)를 새로 고침 없이 연다. */
export function openLink(href: string): void {
  const [path = '/', query = ''] = href.split('?');
  const { projectId, search } = splitProject(query === '' ? '' : `?${query}`);
  if (projectId !== null) {
    app.selectProject(projectId);
  }
  navigate(path + search);
}
