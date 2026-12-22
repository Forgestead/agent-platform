import { useSyncExternalStore } from 'react';

import { KEYS, readText, writeText } from '../lib/storage.ts';

/** 채팅 패널의 열림(오른쪽 아래 「채팅」 단추, Alt+C). 새로고침해도 이 탭에서는 그대로다. */
const listeners = new Set<() => void>();
let open = readText(KEYS.chatOpen, 'session') === '1';

function set(next: boolean): void {
  open = next;
  writeText(KEYS.chatOpen, next ? '1' : null, 'session');
  listeners.forEach((fn) => fn());
}

export const chatPanel = {
  isOpen: () => open,
  open: () => set(true),
  close: () => set(false),
  toggle: () => set(!open),
};

export function useChatOpen(): boolean {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => open,
    () => open,
  );
}
