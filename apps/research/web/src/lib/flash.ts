import { useEffect, useRef, useState } from 'react';

import type { RecordKind } from './resource.ts';

/**
 * 기록이 생기면 그 카드에 잠깐 표시가 난다(설계 5.5 원칙). 앱이 `record` 실시간 알림마다 `flash(kind, id)` 를 부르고,
 * 카드는 `useFlash(['finding'])` 나 줄 하나는 `useFlash(['reference:12'])` 로 받아 `.flash` 클래스를 잠깐 붙인다.
 */
const DURATION_MS = 2300;
type Listener = (keys: ReadonlySet<string>) => void;
const listeners = new Set<Listener>();

export function flash(kind: RecordKind, id: number | null): void {
  const keys = new Set<string>([kind]);
  if (id !== null) {
    keys.add(`${kind}:${id}`);
  }
  listeners.forEach((fn) => fn(keys));
}

/** 열쇠 중 하나에 표시가 나면 잠깐 true. 애니메이션을 처음부터 다시 돌리려고 한 번 껐다 켠다. */
export function useFlash(keys: readonly string[]): boolean {
  const [on, setOn] = useState(false);
  const keyRef = useRef(keys);
  keyRef.current = keys;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const fn: Listener = (hit) => {
      if (!keyRef.current.some((k) => hit.has(k))) {
        return;
      }
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      setOn(false);
      frame = requestAnimationFrame(() => {
        setOn(true);
        timer = setTimeout(() => setOn(false), DURATION_MS);
      });
    };
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, []);
  return on;
}
