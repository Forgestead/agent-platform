import { useEffect, useState } from 'react';

interface Toast {
  readonly text: string;
  readonly tone: 'ok' | 'fail';
  readonly id: number;
}

let show: ((t: Toast) => void) | null = null;
let next = 0;

export function toast(text: string, tone: Toast['tone'] = 'ok'): void {
  show?.({ text, tone, id: ++next });
}

export function Toasts() {
  const [current, setCurrent] = useState<Toast | null>(null);
  useEffect(() => {
    show = setCurrent;
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (current === null) {
      return;
    }
    const timer = setTimeout(() => setCurrent(null), current.tone === 'fail' ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [current]);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {current !== null && (
        <button className={`toast ${current.tone}`} onClick={() => setCurrent(null)}>
          {current.text}
        </button>
      )}
    </div>
  );
}
