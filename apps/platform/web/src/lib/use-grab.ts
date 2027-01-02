import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from 'react';

/** 이만큼 움직이기 전에는 누른 것으로 본다. */
const SLOP_PX = 6;

interface Grip {
  /** 처음 누른 자리에서 움직인 만큼 */
  readonly onMove: (at: PointerEvent, dx: number, dy: number) => void;
  /** 놓았으면 그 자리, 그만뒀으면(Esc, 손가락으로 화면을 미는 동작) null */
  readonly onEnd: (at: PointerEvent | null) => void;
}

/**
 * 포인터로 끌기. 브라우저의 끌어 놓기와 달리 끄는 모습과 놓을 자리를 화면이 그린다.
 * 가운데 단추도 받으므로 쓰는 쪽이 거른다. `cancel()` 은 끌던 것을 그만둔다(두 손가락으로 확대할 때).
 * `dragged()` 는 방금 끌었는지 알려 준다: 끌고 놓아도 누른 것으로 치는 브라우저의 click 을 거르는 데 쓴다.
 */
export function useGrab() {
  const moved = useRef(false);
  const stop = useRef<(() => void) | null>(null);
  const quit = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const grab = (e: ReactPointerEvent, grip: Grip): void => {
    if (e.button > 1 || stop.current !== null) {
      return;
    }
    e.stopPropagation();
    moved.current = false;
    const { clientX: x0, clientY: y0, pointerId } = e;
    const events = new AbortController();
    const { signal } = events;
    const end = (at: PointerEvent | null): void => {
      events.abort();
      stop.current = null;
      quit.current = null;
      if (moved.current) {
        grip.onEnd(at);
        setTimeout(() => (moved.current = false), 0);
      }
    };
    stop.current = () => events.abort();
    quit.current = () => end(null);
    const mine = (run: (ev: PointerEvent) => void) => (ev: PointerEvent) => ev.pointerId === pointerId && run(ev);
    addEventListener(
      'pointermove',
      mine((ev) => {
        const [dx, dy] = [ev.clientX - x0, ev.clientY - y0];
        if (moved.current || Math.hypot(dx, dy) >= SLOP_PX) {
          moved.current = true;
          grip.onMove(ev, dx, dy);
        }
      }),
      { signal },
    );
    addEventListener('pointerup', mine(end), { signal });
    addEventListener(
      'pointercancel',
      mine(() => end(null)),
      { signal },
    );
    window.addEventListener('keydown', (ev) => ev.key === 'Escape' && end(null), { signal });
  };
  return { grab, dragged: () => moved.current, cancel: () => quit.current?.() };
}
