import * as T from 'three';

import type { StageLine, StageModel, StagePart } from '../data.ts';
import { compile, type Compute, type Expr, type Vars } from '../expr.ts';
import {
  circuit,
  clamp,
  faceCamera,
  glow,
  instanced,
  labelPlane,
  lerp,
  metal,
  pose,
  put,
  rnd,
  roomEnv,
  texture,
  tint,
  touch,
  white,
} from '../kit.ts';
import type { MakeWorld } from '../world.ts';

/** AI 가 주제에 맞춰 설계한 장면. 값과 셈 식만 받아 그린다(설계가 실행하는 코드는 없다). */

const DUST = 320;
/** 선 하나를 나누는 토막과, 선마다 흐르는 빛. */
const PIECES = 18;
const SPARKS = 3;
const DEG = Math.PI / 180;

/** 크기 1 인 모양. */
const SHAPES: Readonly<Record<StagePart['shape'], () => T.BufferGeometry>> = {
  box: () => new T.BoxGeometry(1, 1, 1),
  sphere: () => new T.SphereGeometry(0.5, 40, 28),
  cylinder: () => new T.CylinderGeometry(0.5, 0.5, 1, 48),
  cone: () => new T.ConeGeometry(0.5, 1, 40),
  // 구멍이 위를 보는 고리
  ring: () => new T.TorusGeometry(0.46, 0.04, 14, 80).rotateX(Math.PI / 2).scale(1, 12.5, 1),
  tube: () => new T.CylinderGeometry(0.5, 0.5, 1, 48, 1, true),
  capsule: () => new T.CapsuleGeometry(0.25, 0.5, 10, 28).scale(2, 1, 2),
  gem: () => new T.OctahedronGeometry(0.5),
};

function material(part: StagePart): T.Material {
  const side = part.shape === 'tube' ? T.DoubleSide : T.FrontSide;
  switch (part.finish) {
    case 'glow':
      return new T.MeshBasicMaterial({ color: '#fff', side });
    case 'glass':
      return metal('#fff', 0.1, 0.08, { transparent: true, opacity: 0.26, depthWrite: false, side });
    case 'matte':
      return metal('#fff', 0.05, 0.85, { side });
    case 'metal':
      return metal('#fff', 0.65, 0.34, { side });
  }
}

export const custom: MakeWorld = (data) => {
  const model = data.model!;
  const scene = new T.Scene();
  scene.background = new T.Color(data.color).multiplyScalar(0.012).add(new T.Color('#03050a'));
  scene.fog = new T.FogExp2(scene.background.getHex(), 0.011);
  scene.environment = roomEnv;
  scene.environmentIntensity = 0.45;
  const key = new T.DirectionalLight('#dfe9ff', 1.9);
  key.position.set(-7, 12, 10);
  const rim = new T.DirectionalLight(data.color, 0.7);
  rim.position.set(9, 4, -10);
  scene.add(key, rim);
  addFloor(scene, model, data.color, data.ground);

  const shots = new Set(model.shots.map((s) => s.name));
  const read = (e: Expr) => compile(e, shots);
  const parts = model.parts.map((p) => makePart(scene, p, read));
  const lines = model.lines.map((l) => makeLine(scene, l, read));
  const dust = model.dust ? instanced(new T.BoxGeometry(0.05, 0.05, 0.05), white(), DUST) : null;
  if (dust !== null) {
    scene.add(dust);
  }
  const shotOf = (name: string) => model.shots.find((s) => s.name === name) ?? model.shots[0]!;

  return {
    scene,
    // 첫 자리로 조금 멀리에서 기울어 날아든다
    intro(shot) {
      const { from, to, fov } = shotOf(shot).start;
      const away = (k: 0 | 1 | 2) => to[k] + (from[k] - to[k]) * 1.35;
      return pose([away(0), away(1), away(2)], to, Math.min(100, fov + 14), 0.18);
    },
    move(shot) {
      const { start, end } = shotOf(shot);
      return [
        [1, start],
        ['end', end],
      ];
    },
    frame(clock, camera) {
      const t = clock.t - data.start;
      const at = (i: number, n: number): Vars => ({ t, i, n, since: clock.since });
      for (const draw of [...parts, ...lines]) {
        draw(at, camera, t);
      }
      if (dust !== null) {
        for (let i = 0; i < DUST; i++) {
          const y = ((rnd(i * 3) * 30 + t * (0.3 + 0.5 * rnd(i))) % 30) - 8;
          put(dust, i, (rnd(i) - 0.5) * 60, y, (rnd(i * 7) - 0.5) * 60, { sx: 0.5 + rnd(i * 9) });
          tint(dust, i, data.color, 0.7 * rnd(i * 11));
        }
        touch(dust);
      }
      return 0.5;
    },
  };
};

type Draw = (at: (i: number, n: number) => Vars, camera: T.PerspectiveCamera, t: number) => void;
type Read = (e: Expr) => Compute;

const read3 = (read: Read, e: readonly [Expr, Expr, Expr]) => [read(e[0]), read(e[1]), read(e[2])] as const;

function makePart(scene: T.Scene, part: StagePart, read: Read): Draw {
  const mesh = instanced(SHAPES[part.shape](), material(part), part.count);
  if (part.finish === 'glass') {
    mesh.renderOrder = 2;
  }
  scene.add(mesh);
  const [x, y, z] = read3(read, part.at);
  const [w, h, d] = read3(read, part.size);
  const [rx, ry, rz] = read3(read, part.turn);
  const [blend, light, show] = [read(part.blend), read(part.light), read(part.show)];
  const labels = part.labels.slice(0, part.count).map((text) => {
    const wide = Math.max(3, [...text].length * 0.95) * part.labelSize;
    const plane = labelPlane(text, wide, part.labelSize * 1.25);
    scene.add(plane);
    return plane;
  });
  return (at, camera) => {
    for (let i = 0; i < part.count; i++) {
      const v = at(i, part.count);
      const k = clamp(show(v));
      const [px, py, pz] = [x(v), y(v), z(v)];
      put(mesh, i, px, py, pz, {
        sx: Math.max(1e-4, w(v) * k),
        sy: Math.max(1e-4, h(v) * k),
        sz: Math.max(1e-4, d(v) * k),
        rx: rx(v) * DEG,
        ry: ry(v) * DEG,
        rz: rz(v) * DEG,
      });
      tint(mesh, i, part.color, clamp(light(v), 0, 6), [part.other, clamp(blend(v))]);
      const label = labels[i];
      if (label !== undefined) {
        label.visible = k > 0.4;
        label.position.set(px + part.labelAt[0], py + part.labelAt[1], pz + part.labelAt[2]);
        faceCamera(label, camera);
      }
    }
    touch(mesh);
  };
}

function makeLine(scene: T.Scene, line: StageLine, read: Read): Draw {
  const mesh = instanced(new T.BoxGeometry(1, 1, 1), white(), line.count * PIECES);
  const sparks = line.flow === 0 ? null : instanced(new T.SphereGeometry(0.5, 14, 10), glow('#ffffff', 1), line.count * SPARKS);
  scene.add(mesh);
  if (sparks !== null) {
    scene.add(sparks);
  }
  const [from, to] = [read3(read, line.from), read3(read, line.to)];
  const [light, show] = [read(line.light), read(line.show)];
  return (at, _camera, t) => {
    for (let i = 0; i < line.count; i++) {
      const v = at(i, line.count);
      const a = from.map((f) => f(v)) as [number, number, number];
      const b = to.map((f) => f(v)) as [number, number, number];
      // 나타날 때 시작점에서 끝점으로 그어진다
      const grown = clamp(show(v));
      const point = (k: number): readonly [number, number, number] => [
        lerp(a[0], b[0], k),
        lerp(a[1], b[1], k) + line.bend * 4 * k * (1 - k),
        lerp(a[2], b[2], k),
      ];
      const bright = clamp(light(v), 0, 6);
      for (let j = 0; j < PIECES; j++) {
        const p = point((j / PIECES) * grown);
        const q = point(((j + 1) / PIECES) * grown);
        const [dx, dy, dz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        const length = Math.hypot(dx, dy, dz);
        const id = i * PIECES + j;
        put(mesh, id, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2, {
          sx: grown === 0 ? 1e-4 : line.thick,
          sy: grown === 0 ? 1e-4 : line.thick,
          sz: Math.max(1e-4, length * 1.02),
          ...facing(dx, dy, dz),
        });
        tint(mesh, id, line.color, bright);
      }
      for (let j = 0; sparks !== null && j < SPARKS; j++) {
        const raw = t * line.flow + j / SPARKS + i * 0.37;
        const k = raw - Math.floor(raw);
        const p = point(k);
        put(sparks, i * SPARKS + j, p[0], p[1], p[2], { sx: k <= grown && grown > 0 ? line.thick * 4.5 : 1e-4 });
        tint(sparks, i * SPARKS + j, line.color, bright * 2.4);
      }
    }
    touch(mesh);
    if (sparks !== null) {
      touch(sparks);
    }
  };
}

/** z 축이 그 방향을 보게 하는 회전(XYZ 차례). */
function facing(dx: number, dy: number, dz: number): { rx: number; ry: number } {
  return { rx: Math.atan2(-dy, dz), ry: Math.atan2(dx, Math.hypot(dy, dz)) };
}

/** 바닥은 빛을 받지 않는다. 받게 하면 역광이 바닥에 비쳐 화면을 덮는다. 가장자리로 갈수록 사라진다. */
function addFloor(scene: T.Scene, model: StageModel, color: string, ground: readonly [string, string]): void {
  if (model.floor === 'none') {
    return;
  }
  const fade = (inner: string, outer: string) =>
    texture(512, 512, (x) => {
      const g = x.createRadialGradient(256, 256, 0, 256, 256, 256);
      g.addColorStop(0, inner);
      g.addColorStop(1, outer);
      x.fillStyle = g;
      x.fillRect(0, 0, 512, 512);
    });
  const add = (map: T.Texture | null, alpha: T.Texture, tint: T.Color, y: number) => {
    const floor = new T.Mesh(
      new T.PlaneGeometry(160, 160),
      new T.MeshBasicMaterial({ map, alphaMap: alpha, color: tint, transparent: true, depthWrite: false }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = y;
    floor.renderOrder = -1;
    scene.add(floor);
  };
  const edge = fade('#fff', '#000');
  add(null, edge, new T.Color(color).multiplyScalar(0.07), -0.03);
  if (model.floor !== 'plain') {
    add(model.floor === 'grid' ? gridLines(ground[1]) : circuit(...ground), edge, new T.Color('#fff'), -0.02);
  }
}

function gridLines(color: string): T.CanvasTexture {
  return texture(
    256,
    256,
    (x) => {
      x.clearRect(0, 0, 256, 256);
      x.strokeStyle = color;
      x.lineWidth = 3;
      x.strokeRect(0, 0, 256, 256);
    },
    56,
  );
}
