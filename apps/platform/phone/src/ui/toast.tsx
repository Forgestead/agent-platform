import { useEffect, useState } from 'react';

import { Icon } from './icons.tsx';

interface Toast {
  readonly text: string;
  readonly tone: 'ok' | 'fail';
  readonly id: number;
  /** 화면 아래에서 띄울 높이. 아래 막대, 고정한 단추, 입력칸을 가리지 않는다 */
  readonly bottom: number;
}

const SHOWN_MS = { ok: 2400, fail: 6000 } as const;
/** 사라지는 움직임의 길이(`overlay.css` 의 `toast-out` 과 같다) */
const LEAVE_MS = 180;

let show: ((t: Toast) => void) | null = null;
let next = 0;

/** 누른 것의 결과를 한 줄로. 화면 아래, 누른 단추 바로 위에 잠깐 보인다 */
export function toast(text: string, tone: Toast['tone'] = 'ok'): void {
  const tops = [...document.querySelectorAll('.bar, .foot, .composer')].map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0);
  const top = Math.min(window.innerHeight, ...tops.map((r) => r.top));
  show?.({ text, tone, id: ++next, bottom: window.innerHeight - top + 12 });
}

export function Toasts() {
  const [current, setCurrent] = useState<Toast | null>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    show = (t) => {
      setLeaving(false);
      setCurrent(t);
    };
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (current === null) {
      return;
    }
    const timer = leaving
      ? setTimeout(() => setCurrent(null), LEAVE_MS)
      : setTimeout(() => setLeaving(true), current.tone === 'fail' ? SHOWN_MS.fail : SHOWN_MS.ok);
    return () => clearTimeout(timer);
  }, [current, leaving]);
  return (
    <div className="toasts" role="status" aria-live="polite" style={{ bottom: current?.bottom ?? 0 }}>
      {current !== null && (
        <button key={current.id} className={`toast ${current.tone} ${leaving ? 'leaving' : ''}`} onClick={() => setLeaving(true)}>
          <Icon name={current.tone === 'fail' ? 'alert' : 'check'} />
          <span>{current.text}</span>
        </button>
      )}
    </div>
  );
}
