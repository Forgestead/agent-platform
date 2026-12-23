import { type ReactNode, useSyncExternalStore } from 'react';

/** 차트 마크의 떠 있는 설명(마우스·키보드 초점). 화면에 하나만 둔다. */
interface Tip {
  readonly x: number;
  readonly y: number;
  readonly content: ReactNode;
}

const listeners = new Set<() => void>();
let current: Tip | null = null;

function set(next: Tip | null): void {
  current = next;
  listeners.forEach((fn) => fn());
}

/** 마크에 붙일 처리기: 마우스를 올리거나 초점이 오면 보이고, 떠나면 숨는다. */
export function tipHandlers(content: ReactNode) {
  const show = (x: number, y: number) => set({ x, y, content });
  return {
    onMouseMove: (e: { clientX: number; clientY: number }) => show(e.clientX, e.clientY),
    onMouseLeave: () => set(null),
    onFocus: (e: { currentTarget: Element }) => {
      const r = e.currentTarget.getBoundingClientRect();
      show(r.left + r.width / 2, r.top);
    },
    onBlur: () => set(null),
  };
}

export function TipHost() {
  const tip = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
    () => current,
  );
  if (tip === null) {
    return null;
  }
  const left = Math.min(tip.x + 12, window.innerWidth - 290);
  return (
    <div className="tip" style={{ left, top: tip.y + 16 }}>
      {tip.content}
    </div>
  );
}
