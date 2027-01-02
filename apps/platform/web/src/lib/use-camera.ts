import type { TeamSpot } from '@forgestead/agent-core/api/teams.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { Box } from './team-layout.ts';

/** 공간의 (0, 0)이 화면에 놓이는 자리와 배율 */
export interface Camera extends TeamSpot {
  readonly z: number;
}
type Pointer = Pick<PointerEvent, 'clientX' | 'clientY'>;

const MIN_ZOOM = 0.2;
const FIRST_ZOOM = 0.45;
const MAX_ZOOM = 1.6;
const ZOOM_STEP = 1.25;
const FLY_MS = 340;
/** 전체 보기가 비워 두는 가장자리. 위는 안내와 구역 이름, 아래는 도구 막대의 자리다. */
const MARGIN = { side: 36, top: 72, bottom: 72 };
/** 이보다 좁으면 도구 막대가 두 줄이 된다(agents.css 의 `@container`). */
const NARROW_PX = 800;
const SECOND_BAR_PX = 50;

const EDGE_PX = 44;
const EDGE_STEP_PX = 12;
/** 가장자리를 지나가기만 할 때는 밀지 않는다. */
const EDGE_WAIT_MS = 250;
const LINE_PX = 24;
const WHEEL_MAX = 25;

const bottomOf = (el: HTMLElement): number => MARGIN.bottom + (el.clientWidth < NARROW_PX ? SECOND_BAR_PX : 0);

/** 넓은 공간을 들여다보는 창. 이동, 확대와 축소를 맡는다. `bounds` 는 전체 보기가 담을 곳이다. */
export function useCamera(el: HTMLElement | null, bounds: Box | null) {
  const [cam, setCam] = useState<Camera>({ x: 0, y: 0, z: 1 });
  const [flying, setFlying] = useState(false);
  const now = useRef(cam);
  const all = useRef(bounds);
  /** 사람이 움직인 뒤에는 창의 크기가 바뀌어도 맞추지 않는다. */
  const touched = useRef(false);
  const landing = useRef(0);
  const edge = useRef<{ at: Pointer; run: () => void; since: number | null; readonly timer: number } | null>(null);
  useLayoutEffect(() => {
    all.current = bounds;
  });

  const go = useCallback((next: Camera, fly = false): void => {
    clearTimeout(landing.current);
    now.current = next;
    setCam(next);
    setFlying(fly);
    if (fly) {
      landing.current = window.setTimeout(() => setFlying(false), FLY_MS);
    }
  }, []);

  const fitTo = useCallback(
    (b: Box | null, fly: boolean): void => {
      if (el === null || b === null) {
        return;
      }
      touched.current = false;
      const w = el.clientWidth - MARGIN.side * 2;
      const h = el.clientHeight - MARGIN.top - bottomOf(el);
      // 처음 열 때는 좁은 화면(휴대폰)에서도 이름을 읽을 수 있게 덜 줄이고, 넘치면 왼쪽 위부터 보인다.
      const z = Math.max(fly ? MIN_ZOOM : FIRST_ZOOM, Math.min(1, w / b.w, h / b.h));
      const dx = Math.max(0, w - b.w * z) / 2;
      const dy = Math.max(0, h - b.h * z) / 2;
      go({ z, x: MARGIN.side + dx - b.x * z, y: MARGIN.top + dy - b.y * z }, fly);
    },
    [el, go],
  );

  /** `at`(없으면 가운데)이 제자리에 있게 배율을 바꾼다. */
  const zoomTo = useCallback(
    (to: number, at?: Pointer): void => {
      if (el === null) {
        return;
      }
      const box = el.getBoundingClientRect();
      const px = at === undefined ? box.width / 2 : at.clientX - box.left;
      const py = at === undefined ? box.height / 2 : at.clientY - box.top;
      const c = now.current;
      const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, to));
      touched.current = true;
      go({ z, x: px - ((px - c.x) / c.z) * z, y: py - ((py - c.y) / c.z) * z }, at === undefined);
    },
    [el, go],
  );

  const panTo = useCallback(
    (to: TeamSpot, fly = false): void => {
      touched.current = true;
      go({ ...now.current, x: to.x, y: to.y }, fly);
    },
    [go],
  );

  useLayoutEffect(() => {
    if (el === null) {
      return;
    }
    const watch = new ResizeObserver(() => touched.current || fitTo(all.current, false));
    watch.observe(el);
    fitTo(all.current, false);
    return () => watch.disconnect();
  }, [el, fitTo]);

  // React 의 onWheel 은 passive 라 브라우저의 확대와 뒤로 가기를 막지 못한다.
  useEffect(() => {
    const onWheel = (e: WheelEvent): void => {
      if ((e.target as Element).closest('.zone-pop') !== null) {
        return;
      }
      e.preventDefault();
      const unit = e.deltaMode === 0 ? 1 : LINE_PX;
      const { x, y, z } = now.current;
      if (e.ctrlKey || e.metaKey) {
        // 마우스의 휠은 한 칸이 크고 트랙패드는 잘게 온다. 한 번에 바뀌는 만큼을 묶는다.
        const turn = Math.max(-WHEEL_MAX, Math.min(WHEEL_MAX, e.deltaY * unit));
        zoomTo(z * Math.exp(-turn * 0.008), e);
      } else {
        const aside = e.shiftKey && e.deltaX === 0;
        panTo({ x: x - (aside ? e.deltaY : e.deltaX) * unit, y: y - (aside ? 0 : e.deltaY) * unit });
      }
    };
    el?.addEventListener('wheel', onWheel, { passive: false });
    return () => el?.removeEventListener('wheel', onWheel);
  }, [el, panTo, zoomTo]);

  const settle = useCallback((): void => {
    clearInterval(edge.current?.timer);
    edge.current = null;
  }, []);
  useEffect(
    () => () => {
      settle();
      clearTimeout(landing.current);
    },
    [settle],
  );

  /** 끄는 동안 부른다. 가장자리에 머물면 가려진 곳이 보이게 밀고 `run` 을 부른다. 놓으면 `settle` 을 부른다. */
  const follow = (at: Pointer, run: () => void): void => {
    if (edge.current !== null) {
      edge.current.at = at;
      edge.current.run = run;
      return;
    }
    const tick = (): void => {
      const e = edge.current;
      const box = el?.getBoundingClientRect();
      if (e === null || box === undefined) {
        return;
      }
      const px = e.at.clientX - box.left;
      const py = e.at.clientY - box.top;
      const inside = px > 0 && py > 0 && px < box.width && py < box.height;
      const dx = px < EDGE_PX ? EDGE_STEP_PX : px > box.width - EDGE_PX ? -EDGE_STEP_PX : 0;
      const dy = py < EDGE_PX ? EDGE_STEP_PX : py > box.height - EDGE_PX ? -EDGE_STEP_PX : 0;
      if (!inside || (dx === 0 && dy === 0)) {
        e.since = null;
        return;
      }
      e.since ??= performance.now();
      if (performance.now() - e.since >= EDGE_WAIT_MS) {
        panTo({ x: now.current.x + dx, y: now.current.y + dy });
        e.run();
      }
    };
    edge.current = { at, run, since: null, timer: window.setInterval(tick, 16) };
  };

  /** 화면의 점이 가리키는 공간의 점 */
  const point = (at: Pointer): TeamSpot => {
    const box = el!.getBoundingClientRect();
    const c = now.current;
    return { x: (at.clientX - box.left - c.x) / c.z, y: (at.clientY - box.top - c.y) / c.z };
  };

  /** 보이는 곳의 한가운데에 놓으려면 왼쪽 위가 있을 자리 */
  const middle = (size: Box): TeamSpot => {
    const c = now.current;
    return {
      x: Math.round(((el?.clientWidth ?? 0) / 2 - c.x) / c.z - size.w / 2),
      y: Math.round(((el?.clientHeight ?? 0) / 2 - c.y) / c.z - size.h / 2),
    };
  };

  /** 가려져 있으면 보이는 만큼만 움직인다. */
  const see = (b: Box): void => {
    if (el === null) {
      return;
    }
    const c = now.current;
    const left = b.x * c.z + c.x;
    const top = b.y * c.z + c.y;
    const dx = left < 24 ? 24 - left : Math.min(0, el.clientWidth - 24 - left - b.w * c.z);
    const dy = top < MARGIN.top ? MARGIN.top - top : Math.min(0, el.clientHeight - bottomOf(el) - top - b.h * c.z);
    if (dx !== 0 || dy !== 0) {
      panTo({ x: c.x + dx, y: c.y + dy }, true);
    }
  };

  return {
    cam,
    flying,
    current: (): Camera => now.current,
    fitTo,
    zoomTo,
    zoomIn: () => zoomTo(now.current.z * ZOOM_STEP),
    zoomOut: () => zoomTo(now.current.z / ZOOM_STEP),
    panTo,
    follow,
    settle,
    point,
    middle,
    see,
  };
}
export type CameraControl = ReturnType<typeof useCamera>;
