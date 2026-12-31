import * as T from 'three';

import type { TextBox } from './data.ts';
import { H, type PlaneText, W } from './kit.ts';

const corner = new T.Vector3();

/** 장면 속 이름(`measured`)이 화면에서 차지하는 자리. 카메라 뒤의 것은 뺀다. */
export function planeBoxes(scene: T.Scene, camera: T.PerspectiveCamera): TextBox[] {
  const out: TextBox[] = [];
  scene.updateMatrixWorld();
  scene.traverseVisible((o) => {
    if (o.userData['measured'] !== true) {
      return;
    }
    const { text, half } = o.userData['text'] as PlaneText;
    if (text === '') {
      return;
    }
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      corner.set(sx * half[0], sy * half[1], 0).applyMatrix4(o.matrixWorld);
      if (corner.clone().applyMatrix4(camera.matrixWorldInverse).z > -camera.near) {
        return;
      }
      corner.project(camera);
      xs.push(((corner.x + 1) / 2) * W);
      ys.push(((1 - corner.y) / 2) * H);
    }
    out.push({
      text,
      over: false,
      group: o.parent === scene ? null : (o.parent?.id ?? null),
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
    });
  });
  return out;
}
