import { useSyncExternalStore } from 'react';

import { KEYS, writeText } from './storage.ts';

/**
 * 밝은·어두운 테마. `<html data-theme>` 와 localStorage(`KEYS.theme`) 하나로 정한다. 첫 그리기 전 값은
 * `index.html` 의 짧은 스크립트가 넣는다. 다른 브라우저 탭이 바꿔도 `storage` 이벤트로 따라간다.
 */
export type Theme = 'light' | 'dark';

const listeners = new Set<() => void>();

function read(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

function apply(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  listeners.forEach((fn) => fn());
}

export function toggleTheme(): void {
  const next: Theme = read() === 'dark' ? 'light' : 'dark';
  apply(next);
  // 저장하지 못해도 이번 화면에는 적용된다
  writeText(KEYS.theme, next);
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEYS.theme && (e.newValue === 'dark' || e.newValue === 'light')) {
      apply(e.newValue);
    }
  });
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read,
    read,
  );
}
