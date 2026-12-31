import * as T from 'three';

import {
  circuit,
  clamp,
  ex,
  faceCamera,
  glow,
  instanced,
  io,
  labelPlane,
  lerp,
  measured,
  metal,
  type Pose,
  pose,
  put,
  rnd,
  roomEnv,
  textPlane,
  tint,
  touch,
  white,
} from '../kit.ts';
import type { MakeWorld } from '../world.ts';

/** 값의 크기를 견주는 빛기둥. 샷: wide(하나씩 솟는다), item:N(그 기둥으로 다가간다), top. */

const DUST = 260;
/** 가장 큰 값의 기둥 높이. */
const TALL = 9;

export const bars: MakeWorld = (data) => {
  const scene = new T.Scene();
  scene.background = new T.Color('#05060d');
  scene.fog = new T.FogExp2('#060814', 0.014);
  scene.environment = roomEnv;
  scene.environmentIntensity = 0.3;
  const floor = new T.Mesh(
    new T.PlaneGeometry(160, 160),
    metal('#070a14', 0.8, 0.3, { emissive: '#fff', emissiveMap: circuit('#152a52', '#2c56a0') }),
  );
  floor.rotation.x = -Math.PI / 2;
  const sun = new T.DirectionalLight('#cfe0ff', 1.3);
  sun.position.set(-5, 10, 9);
  const dust = instanced(new T.BoxGeometry(0.05, 0.05, 0.05), white(), DUST);
  scene.add(floor, sun, dust);

  const most = Math.max(...data.items.map((i) => i.value), 1e-9);
  const mid = (data.items.length - 1) / 2;
  const columns = data.items.map((item, i) => {
    const x = (i - mid) * 4.2;
    // 아주 작은 값도 바닥에 보이게 한다
    const height = Math.max(0.12, (item.value / most) * TALL);
    const core = new T.Mesh(new T.BoxGeometry(2, 1, 2), metal('#10182a', 0.4, 0.25, { emissive: item.color, emissiveIntensity: 0.22 }));
    const cap = new T.Mesh(new T.BoxGeometry(2.1, 0.09, 2.1), glow(item.color, 2.6));
    const name = labelPlane(item.label, 4, 0.75);
    name.position.set(x, 0.45, 3.8);
    // 적는 값을 주지 않았으면 높이만 보여 준다. 견주려고 정한 높이를 사실처럼 적지 않는다
    const value = measured(textPlane(item.display, 4, 0.95, { color: item.color }));
    const lamp = new T.PointLight(item.color, 30, 12, 1.6);
    core.position.x = cap.position.x = value.position.x = lamp.position.x = x;
    scene.add(core, cap, name, value, lamp);
    return { x, height, core, cap, name, value, lamp };
  });
  const far = Math.max(columns.length * 3.1, TALL * 1.15) + 5;
  const overview = (k: number): Pose =>
    pose([lerp(-0.45, 0.35, k) * far, lerp(2.2, 5.4, k), far], [0, TALL * 0.3, 0], 50, lerp(-0.04, 0.02, k));

  return {
    scene,
    intro: () => pose([-far * 0.8, 1, far * 0.6], [0, 2, 0], 66, -0.2),
    move(shot, target) {
      if (shot === 'item') {
        const c = columns[clamp(target ?? 0, 0, columns.length - 1)]!;
        // 아래 3분의 1은 얹는 글의 자리다. 그 위에 이름부터 꼭대기의 값까지 다 들어오게 물러난다
        const half = Math.max(4, (c.height + 2.6) / 1.15);
        const back = half / Math.tan((26 * Math.PI) / 180) + 1.5;
        const look = half * 0.3;
        return [
          [1.1, pose([c.x - back * 0.34, look + 1.6, back], [c.x, look, 0], 52, -0.05)],
          ['end', pose([c.x + back * 0.24, look + 2.4, back * 0.93], [c.x, look, 0], 52, 0.03)],
        ];
      }
      if (shot === 'top') {
        return [
          [1.2, pose([-4, TALL + 9, far * 0.6], [0, 1, 0], 50, 0.1)],
          ['end', pose([4, TALL + 8, far * 0.5], [0, 1, 0], 50, -0.05)],
        ];
      }
      return [
        [1, overview(0)],
        ['end', overview(1)],
      ];
    },
    frame({ t }, camera) {
      columns.forEach((c, i) => {
        const k = ex((t - data.start - 0.45 - i * 0.35) / 1.1);
        const h = Math.max(0.02, c.height * k);
        c.core.scale.y = h;
        c.core.position.y = h / 2;
        c.cap.position.y = h + 0.04;
        c.value.position.set(c.x, h + 1, 0);
        c.lamp.position.set(c.x, h + 1, 2);
        c.lamp.intensity = 26 * k + 6 * Math.sin(t * 3 + i) * k;
        c.value.visible = k > 0.1;
        faceCamera(c.name, camera);
        faceCamera(c.value, camera);
      });
      for (let i = 0; i < DUST; i++) {
        put(dust, i, (rnd(i) - 0.5) * 50, (rnd(i * 3) * 14 + t * (0.5 + rnd(i))) % 14, (rnd(i * 7) - 0.5) * 40, { sx: 0.6 + rnd(i * 9) });
        tint(dust, i, data.color, 0.9 * io(rnd(i * 11)));
      }
      touch(dust);
      return 0.5;
    },
  };
};
