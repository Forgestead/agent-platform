import type { JobView, LiveMessage } from '@api/views.ts';
import { useSyncExternalStore } from 'react';

import { jobNotice, JobWatch } from '../lib/job-notice.ts';
import { navigate } from '../lib/router.ts';
import { app } from '../lib/store.ts';
import { toast } from '../ui/toast.tsx';

/**
 * 끝난 작업 알리기: 도는 것을 본 작업이 끝나면(완료, 실패, 중단) 토스트를 띄운다(종류, 제목, 누르면 그 화면).
 * 탭이 가려져 있었으면 못 본 수를 세어 탭 제목 앞에 보이고(`titleWithUnseen`), 탭으로 돌아오면 지운다.
 */
const watch = new JobWatch();
const listeners = new Set<() => void>();
let unseen = 0;

/** 끝난 작업 알림이 보이는 시간: 다른 일을 하다 돌아와도 읽을 수 있게 보통 안내보다 길다. */
const SHOW_MS = 9000;
const SHOW_ERR_MS = 14_000;

function setUnseen(n: number): void {
  if (n !== unseen) {
    unseen = n;
    listeners.forEach((fn) => fn());
  }
}

function open(job: JobView, href: string): void {
  if (job.projectId !== null && job.projectId !== app.snapshot().projectId) {
    app.selectProject(job.projectId);
  }
  app.setDrawer(false);
  navigate(href);
}

/** 실시간 알림 하나를 본다. `app.onLive` 보다 먼저 부른다(작업 줄이 이 알림으로 바뀌기 전 상태와 견준다). */
export function alertOnLive(m: LiveMessage): void {
  if (m.type !== 'job' || !watch.ended(m.job, app.snapshot().activeJobs)) {
    return;
  }
  const s = app.snapshot();
  const other = m.job.projectId === s.projectId ? null : (s.projects?.find((p) => p.id === m.job.projectId)?.name ?? null);
  const notice = jobNotice(m.job, other);
  toast(notice.text, notice.kind, { onOpen: () => open(m.job, notice.href), ms: notice.kind === 'ok' ? SHOW_MS : SHOW_ERR_MS });
  if (typeof document !== 'undefined' && document.hidden) {
    setUnseen(unseen + 1);
  }
}

/** 다시 붙은 뒤 작업 줄을 다시 읽었으면 부른다: 끊긴 사이 바뀐 작업 상태로 맞춘다. */
export function syncAlerts(): void {
  watch.sync(app.snapshot().activeJobs);
}

/** 탭이 다시 보이면 못 본 수를 지운다. 돌려준 함수로 끈다. */
export function startAlerts(): () => void {
  const onVisible = () => {
    if (!document.hidden) {
      setUnseen(0);
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => document.removeEventListener('visibilitychange', onVisible);
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => unseen;

/** 탭이 가려진 사이 끝난 작업 수(탭 제목 앞에 붙인다). */
export function useUnseen(): number {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
