import { useSyncExternalStore } from 'react';

import { X } from './icons.tsx';

/**
 * 토스트: 화면 오른쪽 아래에 잠깐 떴다 사라지는 안내. 종류: '' · ok · err · warn · info(왼쪽 띠 색).
 * 오류는 조금 더 오래 보이고, 닫기 단추로 바로 닫을 수 있다. 스크린 리더는 `role=status`/`alert` 로 읽는다.
 */
export type ToastKind = '' | 'ok' | 'err' | 'warn' | 'info';

interface Item {
  readonly id: number;
  readonly msg: string;
  readonly kind: ToastKind;
  readonly out: boolean;
}

const listeners = new Set<() => void>();
let items: readonly Item[] = [];
let seq = 0;

function set(next: readonly Item[]): void {
  items = next;
  listeners.forEach((fn) => fn());
}

function dismiss(id: number): void {
  set(items.map((t) => (t.id === id ? { ...t, out: true } : t)));
  setTimeout(() => set(items.filter((t) => t.id !== id)), 300);
}

export function toast(msg: string, kind: ToastKind = ''): void {
  if (msg === '') {
    return;
  }
  const id = ++seq;
  // 같은 글이 겹쳐 쌓이지 않게(빠르게 여러 번 누른 단추)
  const rest = items.filter((t) => t.msg !== msg).slice(-4);
  set([...rest, { id, msg, kind, out: false }]);
  setTimeout(() => dismiss(id), kind === 'err' || kind === 'warn' ? 7000 : 4200);
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => items;

export function Toasts() {
  const list = useSyncExternalStore(subscribe, snapshot, snapshot);
  return (
    <div className="toasts">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}${t.out ? ' out' : ''}`} role={t.kind === 'err' ? 'alert' : 'status'}>
          <div className="tx">{t.msg}</div>
          <button type="button" className="icon-btn" aria-label="알림 닫기" onClick={() => dismiss(t.id)}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
