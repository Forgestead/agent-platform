import { useSyncExternalStore } from 'react';

import { KEYS, writeText } from './storage.ts';

/**
 * 테마(어두움, 밝음). `<html data-theme>` 와 localStorage 하나로 정한다. 첫 그리기 전 값은 `index.html` 의 짧은 스크립트가 넣는다.
 * 다른 브라우저 탭이 바꿔도 `storage` 이벤트로 따라간다.
 */
export type Theme = 'dark' | 'light';

const listeners = new Set<() => void>();
const current = (): Theme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function apply(t: Theme): void {
  document.documentElement.dataset.theme = t;
  listeners.forEach((fn) => fn());
}

export function toggleTheme(): void {
  const next: Theme = current() === 'dark' ? 'light' : 'dark';
  apply(next);
  writeText(KEYS.theme, next);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEYS.theme && (e.newValue === 'dark' || e.newValue === 'light')) {
      apply(e.newValue);
    }
  });
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, current, () => 'dark');
}
