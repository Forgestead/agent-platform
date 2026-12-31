import type * as T from 'three';

import { actOf, EVENT_DELAY, fitted, parseShot, type StageScene } from './data.ts';
import { clamp, type Pose, TALL } from './kit.ts';
import { type Clock, NEVER, type World } from './world.ts';

/** 박자들의 샷으로 카메라 길과 일어나는 일의 시각을 정한다. */

type Key = readonly [number, Pose];

export function cameraKeys(scene: StageScene, world: World): Key[] {
  const shots = mergeShots(scene);
  const keys: Key[] = [[scene.start, world.intro(shots[0]!.name)]];
  for (const s of shots) {
    const length = s.end - s.start;
    const move = world.move(s.name, s.target);
    const last = Math.max(...move.map(([at]) => (at === 'end' ? 0 : at)));
    // 박자가 짧으면 길을 그만큼 빠르게 지난다
    const speed = Math.min(1, (length * 0.8) / Math.max(last, 0.01));
    for (const [at, p] of move) {
      const t = at === 'end' ? s.end : s.start + at * speed;
      if (t > keys.at(-1)![0] + 0.02) {
        keys.push([t, p]);
      }
    }
  }
  return keys;
}

/** 샷이 없거나 앞과 같은 박자는 앞 샷을 길게 이어 간다. */
function mergeShots(scene: StageScene): { name: string; target: number | null; start: number; end: number }[] {
  const out: { name: string; target: number | null; start: number; end: number; raw: string }[] = [];
  for (const b of scene.beats) {
    const last = out.at(-1);
    if (last !== undefined && (b.shot === null || b.shot === last.raw)) {
      last.end = b.end;
    } else {
      const raw = b.shot ?? 'wide';
      out.push({ ...parseShot(raw), raw, start: b.start, end: b.end });
    }
  }
  return out;
}

export function events(scene: StageScene): Map<string, number> {
  const out = new Map<string, number>();
  for (const b of scene.beats) {
    if (b.shot === null) {
      continue;
    }
    const { name } = parseShot(b.shot);
    const at = b.start + (EVENT_DELAY[actOf(scene.model, name)] ?? 0);
    for (const key of new Set([name, b.shot])) {
      if (!out.has(key)) {
        out.set(key, at);
      }
    }
  }
  return out;
}

export function clockAt(t: number, at: ReadonlyMap<string, number>, fits: StageScene['fits']): Clock {
  return {
    t,
    since: (event) => {
      const when = at.get(event);
      if (when === undefined) {
        return NEVER;
      }
      return fitted(t - when, fits[event]);
    },
    at: (event) => at.get(event) ?? null,
  };
}

/** 카메라 자리는 가로 화면에 맞춘 것이라, 세로 화면에서는 위아래를 넓혀 좌우가 너무 잘리지 않게 한다. */
function tallFov(fov: number): number {
  const rad = Math.PI / 180;
  return Math.min(108, (2 * Math.atan(Math.tan((fov * rad) / 2) * 1.75)) / rad);
}

/** 자리들을 지나는 부드러운 곡선(에르미트). 손에 든 듯한 아주 작은 흔들림을 더한다. */
export function placeCamera(camera: T.PerspectiveCamera, keys: readonly Key[], t: number): void {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1]![0]) {
    i++;
  }
  const key = (j: number) => keys[clamp(j, 0, keys.length - 1)]!;
  const [k0, k1, k2, k3] = [key(i - 1), key(i), key(i + 1), key(i + 2)];
  const d = k2[0] - k1[0];
  const u = d <= 0 ? 1 : clamp((t - k1[0]) / d);
  const curve = (f: (p: Pose) => number) => {
    const [p0, p1, p2, p3] = [f(k0[1]), f(k1[1]), f(k2[1]), f(k3[1])];
    const m1 = k2[0] === k0[0] ? 0 : ((p2 - p0) / (k2[0] - k0[0])) * d;
    const m2 = k3[0] === k1[0] ? 0 : ((p3 - p1) / (k3[0] - k1[0])) * d;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2 + (u3 - u2) * m2;
  };
  const shake = 0.012;
  camera.position.set(
    curve((p) => p.from[0]) + Math.sin(t * 2.1) * shake,
    curve((p) => p.from[1]) + Math.sin(t * 2.7 + 1) * shake,
    curve((p) => p.from[2]),
  );
  const fov = clamp(
    curve((p) => p.fov ?? 50),
    20,
    100,
  );
  camera.fov = TALL ? tallFov(fov) : fov;
  camera.updateProjectionMatrix();
  camera.up.set(0, 1, 0);
  camera.lookAt(
    curve((p) => p.to[0]),
    curve((p) => p.to[1]),
    curve((p) => p.to[2]),
  );
  camera.rotateZ(curve((p) => p.roll ?? 0));
}
