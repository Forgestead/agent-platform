import { useSyncExternalStore } from 'react';

import { notices } from '../lib/notices.ts';

/** 토스트 안의 동작 하나(「보기」처럼 그 일의 화면으로 가는 단추). */
export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

/** 토스트: 화면 오른쪽 아래(dev, research 와 같은 자리)에 잠깐 떴다 사라지는 한 줄. 종류: '' · ok · err(테두리 색). */
interface Item {
  readonly id: number;
  readonly msg: string;
  readonly kind: string;
  readonly action: ToastAction | null;
  readonly fading: boolean;
}

const SHOW_MS = 4200;
/** 오류와 동작이 달린 토스트는 읽고 누를 틈을 더 준다. */
const LONG_SHOW_MS = 7000;
const FADE_MS = 320;
const listeners = new Set<() => void>();
let items: readonly Item[] = [];
let seq = 0;

function set(next: readonly Item[]): void {
  items = next;
  listeners.forEach((fn) => fn());
}

function dismiss(id: number): void {
  set(items.filter((t) => t.id !== id));
}

export function toast(msg: string, kind = '', action: ToastAction | null = null): void {
  if (msg === '') {
    return;
  }
  // 사라진 뒤에도 다시 볼 수 있게. 끝난 작업(동작이 달린다)은 서버의 알림으로 이미 남는다
  if ((kind === 'err' || kind === 'warn') && action === null) {
    notices.add(msg, kind);
  }
  const id = ++seq;
  set([...items, { id, msg, kind, action, fading: false }]);
  setTimeout(
    () => {
      set(items.map((t) => (t.id === id ? { ...t, fading: true } : t)));
      setTimeout(() => dismiss(id), FADE_MS);
    },
    kind === 'err' || action !== null ? LONG_SHOW_MS : SHOW_MS,
  );
}

/** 실패를 토스트로(오류 글 그대로). */
export function toastError(e: unknown): void {
  toast(e instanceof Error ? e.message : String(e), 'err');
}

export function Toasts() {
  const list = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => items,
    () => items,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} style={t.fading ? { transition: 'opacity .3s', opacity: 0 } : undefined}>
          <span style={{ whiteSpace: 'pre-wrap' }}>{t.msg}</span>
          {t.action !== null && (
            <button
              type="button"
              className="link-btn nowrap"
              onClick={() => {
                t.action?.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
