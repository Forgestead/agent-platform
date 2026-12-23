import { useSyncExternalStore } from 'react';

import { notices } from '../lib/notices.ts';
import { ChevronRight, X } from './icons.tsx';

/**
 * 토스트: 화면 오른쪽 아래에 잠깐 떴다 사라지는 안내. 종류: '' · ok · err · warn · info(왼쪽 띠 색).
 * 오류는 조금 더 오래 보이고, 닫기 단추로 바로 닫을 수 있다. 스크린 리더는 `role=status`/`alert` 로 읽는다.
 * `onOpen` 을 주면 글이 단추가 된다(끝난 작업 알림: 누르면 그 화면으로 가고 닫힌다).
 */
export type ToastKind = '' | 'ok' | 'err' | 'warn' | 'info';

export interface ToastOptions {
  /** 글을 누르면 부른다(그 뒤 닫힌다). */
  readonly onOpen?: () => void;
  /** 보이는 시간(밀리초). 주지 않으면 종류에 따라 정한다. */
  readonly ms?: number;
}

interface Item {
  readonly id: number;
  readonly msg: string;
  readonly kind: ToastKind;
  readonly out: boolean;
  readonly onOpen: (() => void) | null;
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

export function toast(msg: string, kind: ToastKind = '', options: ToastOptions = {}): void {
  if (msg === '') {
    return;
  }
  // 사라진 뒤에도 다시 볼 수 있게. 끝난 작업(`onOpen` 이 있다)은 서버의 알림으로 이미 남는다
  if ((kind === 'err' || kind === 'warn') && options.onOpen === undefined) {
    notices.add(msg, kind);
  }
  const id = ++seq;
  // 같은 글이 겹쳐 쌓이지 않게(빠르게 여러 번 누른 단추)
  const rest = items.filter((t) => t.msg !== msg).slice(-4);
  set([...rest, { id, msg, kind, out: false, onOpen: options.onOpen ?? null }]);
  setTimeout(() => dismiss(id), options.ms ?? (kind === 'err' || kind === 'warn' ? 7000 : 4200));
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
          {t.onOpen === null ? (
            <div className="tx">{t.msg}</div>
          ) : (
            <button
              type="button"
              className="tx tx-go"
              title="그 화면으로 가기"
              onClick={() => {
                t.onOpen?.();
                dismiss(t.id);
              }}
            >
              <span>{t.msg}</span>
              <span className="tx-more">
                보기 <ChevronRight size={11} />
              </span>
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="알림 닫기" onClick={() => dismiss(t.id)}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
