import type { JobView, LiveMessage } from '@api/views.ts';
import { here } from '@forgestead/contract/base.ts';
import { useSyncExternalStore } from 'react';

import { HeldNotices, type JobNotice, jobNotice, JobWatch, quietOnScreen } from '../lib/job-notice.ts';
import { navigate } from '../lib/router.ts';
import { app } from '../lib/store.ts';
import { toast } from '../ui/toast.tsx';

/**
 * 끝난 작업 알리기: 도는 것을 본 작업이 끝나면(완료, 실패, 중단) 토스트를 띄운다(종류, 제목, 누르면 그 화면).
 * 탭이 가려져 있으면 토스트를 띄우지 않고 쥐고 있다가(가려진 탭에서 시간이 다 돼 사라지지 않게), 그 수를 탭 제목 앞에
 * 보인다(`titleWithUnseen`). 탭으로 돌아오면 쥔 알림을 띄우고 그때 수를 지운다.
 * 탭이 보이고 지금 그 화면을 보고 있으면 완료 토스트는 건너뛴다(`quietOnScreen`). 가려진 사이 끝난 것은 그대로 쥔다.
 */
interface Pending {
  readonly job: JobView;
  readonly notice: JobNotice;
}

/** 탭으로 돌아올 때 한꺼번에 띄우는 알림 수(토스트는 다섯 개까지 쌓인다: 이것과 「그 밖」 안내 하나). */
const SHOWN_ON_RETURN = 4;
/** 끝난 작업 알림이 보이는 시간: 다른 일을 하다 돌아와도 읽을 수 있게 보통 안내보다 길다. */
const SHOW_MS = 9000;
const SHOW_ERR_MS = 14_000;

const watch = new JobWatch();
const held = new HeldNotices<Pending>((p) => p.notice.kind !== 'ok', SHOWN_ON_RETURN);
const listeners = new Set<() => void>();
let unseen = 0;

function setUnseen(n: number): void {
  if (n !== unseen) {
    unseen = n;
    listeners.forEach((fn) => fn());
  }
}

const hidden = () => typeof document !== 'undefined' && document.hidden;

function open(job: JobView, href: string): void {
  if (job.projectId !== null && job.projectId !== app.snapshot().projectId) {
    app.selectProject(job.projectId);
  }
  app.setDrawer(false);
  navigate(href);
}

function show({ job, notice }: Pending): void {
  toast(notice.text, notice.kind, { onOpen: () => open(job, notice.href), ms: notice.kind === 'ok' ? SHOW_MS : SHOW_ERR_MS });
}

/** 실시간 알림 하나를 본다. `app.onLive` 보다 먼저 부른다(작업 줄이 이 알림으로 바뀌기 전 상태와 견준다). */
export function alertOnLive(m: LiveMessage): void {
  if (m.type !== 'job' || !watch.ended(m.job, app.snapshot().activeJobs)) {
    return;
  }
  // 「선행연구 찾기」가 잇따라 돌리는 분석은 끝의 비교가 한 번에 알린다. 실패는 알린다
  if (m.job.quiet && m.job.status === 'DONE') {
    return;
  }
  const s = app.snapshot();
  const sameProject = m.job.projectId === s.projectId;
  const other = sameProject ? null : (s.projects?.find((p) => p.id === m.job.projectId)?.name ?? null);
  const pending = { job: m.job, notice: jobNotice(m.job, other) };
  if (hidden()) {
    held.hold(pending);
    setUnseen(held.size);
  } else if (!quietOnScreen(pending.notice, sameProject, here() + location.search)) {
    show(pending);
  }
}

/** 다시 붙은 뒤 작업 줄을 다시 읽었으면 부른다: 끊긴 사이 바뀐 작업 상태로 맞춘다. */
export function syncAlerts(): void {
  watch.sync(app.snapshot().activeJobs);
}

/** 탭이 다시 보이면 쥐고 있던 알림을 띄우고 못 본 수를 지운다. 돌려준 함수로 끈다. */
export function startAlerts(): () => void {
  const onVisible = () => {
    if (hidden()) {
      return;
    }
    const { shown, more } = held.release();
    shown.forEach(show);
    if (more > 0) {
      toast(`그 밖에 끝난 작업 ${more}개는 작업 큐에서 보세요.`, 'info', { onOpen: () => app.setDrawer(true), ms: SHOW_MS });
    }
    setUnseen(0);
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
