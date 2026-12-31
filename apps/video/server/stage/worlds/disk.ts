import * as T from 'three';

import { ex, glow, instanced, io, metal, type Pose, pose, put, rnd, studioEnv, texture, tint, touch, white } from '../kit.ts';
import type { Clock, MakeWorld, Move } from '../world.ts';

/** 하드디스크 속. 샷: top, spin(세게 돈다), track(트랙과 섹터가 드러나고 팔이 온다), read(고른 섹터를 읽는다), enter. */

const AMBER = '#ffa126';
const RADIUS = 10;
const TRACKS = 9;
const TRACK = 3 + 5 * 0.76 + 0.035;
const SECTOR = Math.PI / 12;
/** 읽는 머리가 놓이는 각도와 자리. */
const HEAD = 0.35;
const HX = Math.cos(HEAD) * TRACK;
const HZ = Math.sin(HEAD) * TRACK;
const PIVOT = new T.Vector3(14.5, 0.7, 9);
const SPARKS = 700;

const MOVES: Readonly<Record<string, Move>> = {
  top: [
    [1.2, pose([-7, 11, 13], [0.5, 0, 0], 48, 0.15)],
    ['end', pose([-13.5, 4.4, 9], [0, 0.2, 0], 46, -0.08)],
  ],
  spin: [
    [0.2, pose([-13.5, 4.2, 9], [0, 0.2, 0], 46, -0.08)],
    [1.4, pose([-10.6, 1, 4.2], [2, 0.2, -1.4], 64, -0.22)],
    ['end', pose([-4.5, 0.75, 7.6], [4, 0.1, 1.5], 66, -0.14)],
  ],
  track: [
    [0.5, pose([-3, 0.95, 7.6], [4, 0.1, 2.5], 64, -0.1)],
    [1.8, pose([2.4, 1.5, 6.9], [HX, 0.1, HZ], 52, 0.05)],
    ['end', pose([3.8, 1.1, 5.5], [HX, 0.15, HZ], 45, 0.04)],
  ],
  read: [
    [0.7, pose([4.4, 0.95, 4.9], [HX, 0.15, HZ], 42, 0.04)],
    ['end', pose([5.4, 1.5, 5.6], [HX, 0.5, HZ], 46, -0.04)],
  ],
  enter: [
    [0.4, pose([5.2, 1.4, 5.3], [HX, 0.4, HZ], 48)],
    ['end', pose([HX + 0.05, 0.5, HZ + 0.35], [HX, 0, HZ], 80, -0.4)],
  ],
};
const INTROS: Readonly<Record<string, Pose>> = {
  spin: pose([-15, 6.5, 11], [0, 0.2, 0], 48, 0.1),
  track: pose([-8, 1.6, 8.4], [3, 0.1, 1.5], 62, -0.15),
  read: pose([1.6, 2.2, 7.4], [HX, 0.1, HZ], 54, 0.1),
  enter: pose([4, 2, 7], [HX, 0.2, HZ], 52),
};

export const disk: MakeWorld = () => {
  const scene = new T.Scene();
  scene.background = new T.Color('#050403');
  scene.fog = new T.FogExp2('#070504', 0.02);
  scene.environment = studioEnv;
  scene.environmentIntensity = 1.5;
  const plate = addPlate(scene);
  addCase(scene);
  const ring = (inner: number, outer: number, y: number, from = 0, length = Math.PI * 2) => {
    const m = new T.Mesh(
      new T.RingGeometry(inner, outer, length > 6 ? 200 : 24, 1, from, length),
      glow(AMBER, 1, { transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide }),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    return m;
  };
  const tracks = Array.from({ length: TRACKS }, (_, i) => ring(3 + i * 0.76, 3 + i * 0.76 + 0.07, 0.015));
  scene.add(...tracks);
  const sectors = Array.from({ length: 24 }, (_, i) => ring(TRACK - 0.32, TRACK + 0.32, 0.02, i * SECTOR + 0.018, SECTOR - 0.036));
  plate.add(...sectors);
  const arms = [arm(), arm()];
  arms[1]!.group.scale.y = -1;
  const key = new T.PointLight('#ffb45a', 90, 40, 1.5);
  const hot = new T.PointLight(AMBER, 0, 14, 1.6);
  const cool = new T.DirectionalLight('#7fa8ff', 0.05);
  key.position.set(-8, 7, -6);
  hot.position.set(HX, 0.8, HZ);
  cool.position.set(8, 6, -10);
  const sparks = instanced(new T.BoxGeometry(0.06, 0.06, 0.22), white(), SPARKS);
  scene.add(...arms.map((a) => a.group), key, hot, cool, sparks);

  return {
    scene,
    intro: (shot) => INTROS[shot] ?? pose([0.5, 21, 3], [0, 0, 0], 60, 0.9),
    move: (shot) => MOVES[shot] ?? MOVES['top']!,
    frame(clock) {
      const { t, since } = clock;
      const d = since('read');
      plate.rotation.y = angle(clock);
      const track = since('track');
      const seen = Math.max(track, since('spin') - 1.4, d + 0.9);
      tracks.forEach((m, i) => {
        const age = seen - i * 0.08;
        const k = Math.min(1, Math.max(0, age / 0.35));
        m.visible = k > 0;
        (m.material as T.MeshBasicMaterial).color.set(AMBER).multiplyScalar(k * (0.35 + 2.2 * Math.exp(-Math.max(0, age) * 1.6)));
      });
      const cut = Math.max(track - 0.3, d + 0.8);
      sectors.forEach((m, i) => {
        const age = cut - ((i + 12) % 24) * 0.03;
        const k = Math.min(1, Math.max(0, age / 0.3));
        const chosen = i === 0;
        const bright = chosen
          ? d >= 0
            ? 1.2 + 5 * Math.exp(-d * 2.2)
            : 1.5 + 0.5 * Math.sin(t * 9)
          : 0.22 + 0.5 * Math.exp(-Math.max(0, age) * 3);
        m.visible = k > 0;
        (m.material as T.MeshBasicMaterial).color.set(chosen && d >= 0 ? '#ffd9a0' : AMBER).multiplyScalar(k * bright);
      });
      const come = ex(Math.max(track - 0.2, d + 0.9) / 1.1);
      for (const a of arms) {
        a.wing.rotation.y = a.base + (1 - come) * 0.75;
        a.tip.color.set(AMBER).multiplyScalar(d < 0 ? 0.6 : 1 + 6 * Math.exp(-d * 1.8));
      }
      hot.intensity = d < 0 ? 0.6 * come : 0.6 + 9 * Math.exp(-d * 2.4);
      key.intensity = 5 + 5 * io(since('spin'));
      for (let i = 0; i < SPARKS; i++) {
        spark(sparks, i, d - rnd(i * 3) * 0.9);
      }
      touch(sparks);
      return 0.5 + (d >= 0 ? 0.5 * Math.exp(-d * 3) : 0);
    },
  };
};

/** 원판의 각도. 세게 돌다가, 읽는 순간 고른 섹터(0번)가 머리 밑에 온다. */
function angle({ t, at }: Clock): number {
  const spin = at('spin') ?? Infinity;
  const read = at('read');
  const slow = at('track') ?? (read === null ? Infinity : read - 2);
  const speed = (x: number) => 1.2 + 15 * io(x - spin) * (1 - io((x - slow) / 1.2));
  const base = read ?? 0;
  const steps = 90;
  const dt = (t - base) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    sum += speed(base + (i + 0.5) * dt) * dt;
  }
  return -HEAD - SECTOR / 2 + sum;
}

function spark(mesh: T.InstancedMesh, i: number, f: number): void {
  if (f <= 0 || f > 1.5) {
    put(mesh, i, 0, -50, 0);
    tint(mesh, i, AMBER, 0);
    return;
  }
  const a = rnd(i) * 6.283;
  const u = (1.2 + 5 * rnd(i * 7)) * f * 0.8;
  const y = 0.12 + (1 + 4.2 * rnd(i * 11)) * f - 1.3 * f * f;
  const s = 1 - f / 1.5;
  put(mesh, i, HX + Math.cos(a) * u, Math.max(y, 0.05), HZ + Math.sin(a) * u, { sx: s, rx: f * 5, ry: a, rz: f * 3 });
  tint(mesh, i, AMBER, 3.4 * s, ['#fff', 0.4 * rnd(i)]);
}

function addPlate(scene: T.Scene): T.Group {
  const plate = new T.Group();
  const brushed = texture(2048, 2048, (x) => {
    x.fillStyle = '#8f949e';
    x.fillRect(0, 0, 2048, 2048);
    x.translate(1024, 1024);
    for (let i = 0; i < 900; i++) {
      const a = rnd(i + 77) * 6.283;
      x.strokeStyle = rnd(i * 5) > 0.5 ? `rgba(255,255,255,${0.05 + rnd(i) * 0.22})` : `rgba(10,12,20,${0.08 + rnd(i) * 0.3})`;
      x.lineWidth = 1 + rnd(i * 9) * 3;
      x.beginPath();
      x.arc(0, 0, 180 + rnd(i) * 840, a, a + 0.05 + rnd(i * 3) * 0.7);
      x.stroke();
    }
  });
  const face = new T.Mesh(
    new T.RingGeometry(1.7, RADIUS, 200, 1),
    metal('#ffffff', 1, 0.22, { map: brushed, transparent: true, opacity: 0.84 }),
  );
  const uv = face.geometry.attributes['uv'] as T.BufferAttribute;
  const at = face.geometry.attributes['position'] as T.BufferAttribute;
  for (let i = 0; i < at.count; i++) {
    uv.setXY(i, at.getX(i) / (2 * RADIUS) + 0.5, at.getY(i) / (2 * RADIUS) + 0.5);
  }
  face.rotation.x = -Math.PI / 2;
  const edge = new T.Mesh(new T.CylinderGeometry(RADIUS, RADIUS, 0.22, 200, 1, true), metal('#dfe5ee', 1, 0.15));
  edge.position.y = -0.11;
  const hub = new T.Mesh(new T.CylinderGeometry(1.7, 1.9, 0.7, 80), metal('#c9d0dc', 1, 0.22));
  hub.position.y = 0.15;
  const screws = instanced(new T.CylinderGeometry(0.17, 0.17, 0.12, 20), metal('#4a4f5a', 1, 0.3), 6);
  for (let i = 0; i < 6; i++) {
    put(screws, i, Math.cos(i * 1.047) * 1.2, 0.54, Math.sin(i * 1.047) * 1.2);
  }
  plate.add(face, edge, hub, screws);
  scene.add(plate);
  return plate;
}

function addCase(scene: T.Scene): void {
  const low = new T.Mesh(new T.CylinderGeometry(RADIUS, RADIUS, 0.2, 160), metal('#5a606c', 1, 0.25));
  low.position.y = -1.6;
  const base = new T.Mesh(new T.BoxGeometry(34, 0.6, 27), metal('#14161c', 0.85, 0.4));
  base.position.set(3, -2.6, 0);
  const walls = instanced(new T.BoxGeometry(1, 1, 1), metal('#1d2028', 0.9, 0.35), 4);
  put(walls, 0, 3, -0.8, -13.2, { sx: 34, sy: 3.6, sz: 0.8 });
  put(walls, 1, 3, -0.8, 13.2, { sx: 34, sy: 3.6, sz: 0.8 });
  put(walls, 2, -13.6, -0.8, 0, { sx: 0.8, sy: 3.6, sz: 27 });
  put(walls, 3, 19.6, -0.8, 0, { sx: 0.8, sy: 3.6, sz: 27 });
  scene.add(low, base, walls);
}

interface Arm {
  readonly group: T.Group;
  readonly wing: T.Group;
  readonly base: number;
  readonly tip: T.MeshBasicMaterial;
}

/** 읽는 팔. 축(PIVOT)에서 머리(HX, HZ)까지 뻗는다. */
function arm(): Arm {
  const dx = HX - PIVOT.x;
  const dz = HZ - PIVOT.z;
  const length = Math.hypot(dx, dz);
  const shape = new T.Shape();
  shape.moveTo(-1.5, 0);
  shape.lineTo(-0.28, -length + 1.4);
  shape.lineTo(0.28, -length + 1.4);
  shape.lineTo(1.5, 0);
  shape.closePath();
  const hole = new T.Path();
  hole.moveTo(-0.7, -1.8);
  hole.lineTo(0, -length + 4);
  hole.lineTo(0.7, -1.8);
  hole.closePath();
  shape.holes.push(hole);
  const bevel = { depth: 0.28, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3 };
  const blade = new T.Mesh(new T.ExtrudeGeometry(shape, bevel), metal('#cfd6e2', 1, 0.24));
  blade.rotation.x = -Math.PI / 2;
  const spring = new T.Mesh(new T.BoxGeometry(0.4, 0.05, 1.7), metal('#eef2f8', 1, 0.2));
  spring.position.set(0, -0.2, length - 0.9);
  spring.rotation.x = 0.2;
  const head = new T.Mesh(new T.BoxGeometry(0.5, 0.2, 0.62), metal('#20232b', 0.7, 0.3));
  head.position.set(0, -0.5, length);
  const tip = glow('#fff');
  const point = new T.Mesh(new T.BoxGeometry(0.16, 0.05, 0.12), tip);
  point.position.set(0, -0.62, length - 0.05);
  const joint = new T.Mesh(new T.CylinderGeometry(1.7, 1.7, 1.1, 60), metal('#dfe5ee', 1, 0.2));
  const wing = new T.Group();
  wing.add(blade, spring, head, point, joint);
  const base = Math.atan2(dx, dz);
  wing.position.copy(PIVOT);
  const group = new T.Group();
  group.add(wing);
  return { group, wing, base, tip };
}
