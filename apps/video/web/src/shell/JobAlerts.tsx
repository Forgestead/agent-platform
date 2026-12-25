import { projectIdOf, type ScreenRoute } from '@api/screens.ts';
import { useEffect, useRef, useSyncExternalStore } from 'react';

import { chatPanel } from '../chat/chat-store.ts';
import { api } from '../lib/api.ts';
import { useServerEvents } from '../lib/events.ts';
import { isOnScreen, type JobDone, JobWatch } from '../lib/job-done.ts';
import { go } from '../lib/router.ts';
import { useLoad } from '../lib/use-load.ts';
import { toast } from '../ui/toast.tsx';

/** 그 알림의 결과를 지금 보고 있는가: 채팅 답이면 그 프로젝트의 채팅 패널이 열려 있는가. */
function isSeen(route: ScreenRoute, done: JobDone): boolean {
  return done.chat === true ? chatPanel.isOpen() && projectIdOf(route) === done.projectId : isOnScreen(route, done);
}

/** 알림의 「보기」. 채팅 답은 같은 프로젝트면 화면을 옮기지 않고 채팅만 연다. */
function openResult(route: ScreenRoute, done: JobDone): void {
  if (done.board === true) {
    go({ screen: 'board' });
    return;
  }
  if (done.chat !== true || projectIdOf(route) !== done.projectId) {
    go({ screen: done.screen, projectId: done.projectId });
  }
  if (done.chat === true) {
    chatPanel.open();
  }
}

/** 탭이 가려진 동안 쥐고 있는 알림 수(탭 제목의 `(N)`). */
const listeners = new Set<() => void>();
let held: readonly JobDone[] = [];

function setHeld(next: readonly JobDone[]): void {
  held = next;
  listeners.forEach((fn) => fn());
}

export function useHeldAlerts(): number {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => held.length,
    () => held.length,
  );
}

/**
 * 작업 끝 알림(화면에는 아무것도 그리지 않는다): 작업이 끝나거나 실패했는데 그 화면을 보고 있지 않으면 토스트로 알리고
 * 「보기」로 그 화면에 간다. 탭이 가려져 있으면 쥐었다가 탭이 보일 때 띄우고, 그동안 탭 제목에 `(N)` 을 단다.
 * 실시간 연결이 끊겼다 붙으면 지켜보던 작업을 다시 읽어 끊긴 동안 끝난 것도 알린다.
 */
export function JobAlerts({ route }: { readonly route: ScreenRoute }) {
  const watch = useRef<JobWatch | null>(null);
  watch.current ??= new JobWatch();
  const routeRef = useRef(route);
  routeRef.current = route;
  const names = useLoad(
    'project-names',
    () => api.projects(),
    (e) => e.type === 'record' && e.change.what === 'project',
  );
  const namesRef = useRef(names.data);
  namesRef.current = names.data;

  const show = (done: JobDone) => {
    const here = routeRef.current;
    const onScreen = isSeen(here, done);
    // 다른 프로젝트의 작업이면 어느 프로젝트인지 앞에 적는다
    const other = done.board !== true && projectIdOf(here) !== done.projectId;
    const name = namesRef.current?.find((p) => p.id === done.projectId)?.name ?? `프로젝트 ${done.projectId}`;
    toast(
      other ? `${name}: ${done.text}` : done.text,
      done.kind,
      onScreen ? null : { label: '보기', run: () => openResult(routeRef.current, done) },
    );
  };
  const notify = (done: JobDone | null) => {
    if (done === null) {
      return;
    }
    if (document.visibilityState !== 'visible') {
      setHeld([...held, done]);
    } else if (!isSeen(routeRef.current, done)) {
      show(done);
    }
  };
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const showRef = useRef(show);
  showRef.current = show;

  // 처음: 지금 줄에 있거나 도는 작업을 지켜본다(화면을 연 뒤 연결이 끊겨도 끝남을 놓치지 않게)
  useEffect(() => {
    let alive = true;
    api.jobs({ active: true, limit: 200 }).then(
      (jobs) => {
        if (alive) {
          jobs.forEach((job) => notifyRef.current(watch.current!.see(job)));
        }
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);

  useServerEvents((e) => {
    if (e.type === 'job') {
      notify(watch.current!.see(e.job));
    } else if (e.type === 'reconnect') {
      // 끊긴 동안 끝났을 수 있는 작업을 다시 읽는다(없어진 작업은 건너뛴다)
      for (const id of watch.current!.watching()) {
        api.job(id).then(
          (detail) => notifyRef.current(watch.current!.see(detail.job)),
          () => undefined,
        );
      }
    }
  });

  // 탭이 다시 보이면 쥐고 있던 알림을 띄운다
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || held.length === 0) {
        return;
      }
      const list = held;
      setHeld([]);
      list.forEach((done) => showRef.current(done));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return null;
}
