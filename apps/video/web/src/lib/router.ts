import { parseScreen, screenPath, type ScreenRoute } from '@api/screens.ts';
import { type MouseEvent, useSyncExternalStore } from 'react';

/** 주소 기반 화면 전환(새로 고침 없이). 화면 주소는 서버와 같은 표(`api/screens.ts`)를 쓴다. */
const listeners = new Set<() => void>();
let current = location.pathname;

function changed(): void {
  current = location.pathname;
  listeners.forEach((fn) => fn());
}

window.addEventListener('popstate', changed);

export function navigate(path: string): void {
  if (path !== location.pathname) {
    history.pushState(null, '', path);
    changed();
    window.scrollTo({ top: 0 });
  }
}

export function go(route: ScreenRoute): void {
  navigate(screenPath(route));
}

export function useRoute(): ScreenRoute {
  const path = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => current,
  );
  return parseScreen(path) ?? { screen: 'board' };
}

/** `<a href>` 의 클릭을 새로 고침 없는 전환으로 바꾼다(가운데 클릭·Ctrl 클릭은 그대로 새 탭). */
export function onLink(e: MouseEvent<HTMLAnchorElement>): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
    return;
  }
  const href = e.currentTarget.getAttribute('href');
  if (href !== null && href.startsWith('/') && parseScreen(href) !== null) {
    e.preventDefault();
    navigate(href);
  }
}
