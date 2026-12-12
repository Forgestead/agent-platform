import { useSyncExternalStore } from 'react';

/** 밝은·어두운 테마. 고른 값은 localStorage(`va-theme`)에 남고, 첫 문서의 머리 스크립트가 그리기 전에 적용한다. */
const KEY = 'va-theme';
const listeners = new Set<() => void>();

export type Theme = 'light' | 'dark';

function read(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function toggleTheme(): void {
  const next: Theme = read() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // 저장하지 못해도 이번 화면에는 적용된다
  }
  listeners.forEach((fn) => fn());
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
