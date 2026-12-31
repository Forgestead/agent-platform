import * as T from 'three';

import { circuit, clamp, glow, instanced, metal, type Pose, pose, put, rnd, roomEnv, tint, touch, white } from '../kit.ts';
import type { Clock, MakeWorld, Move } from '../world.ts';

/** 기판 위의 메모리(RAM)와 그 너머의 저장장치. 샷: fly, sticks, off(전원이 꺼져 비트가 쏟아진다), storage, enter. */

const RAM = '#2dffb0';
const STORAGE = '#ffa126';
const STICKS = [-4.4, -1.65, 1.65, 4.4];
const LENGTH = 26;
const TALL = 4.2;
const CHIPS = 9;
const DX = 25;
const DZ = -27;
const STORE_BITS = 1500;
const PACKETS = 90;

const MOVES: Readonly<Record<string, Move>> = {
  fly: [
    [0.9, pose([-4.5, 2.2, 13], [0, 2.2, 0], 66, -0.12)],
    [1.9, pose([0, 2.4, 4.5], [0, 2.4, -10], 72, 0.06)],
    ['end', pose([0.1, 2.5, -5], [0, 2.5, -22], 62)],
  ],
  sticks: [
    [1.1, pose([-2.95, 3.4, 4.4], [-3.4, 2.7, -8], 58, 0.08)],
    ['end', pose([-3.1, 2.7, -4], [-2.9, 2.6, -18], 54, -0.04)],
  ],
  off: [
    [0.3, pose([0.1, 2.5, -5.4], [0, 2.5, -22], 62)],
    ['end', pose([0, 1.9, -9.5], [0.2, 2.5, -24], 58, 0.03)],
  ],
  storage: [
    [0.5, pose([0.2, 3.4, -13.5], [4, 3, -26], 58)],
    [1.2, pose([5.5, 6.6, -18], [18, 1.5, -26], 58, -0.18)],
    ['end', pose([15, 5.2, -18.5], [DX, 1.8, DZ], 50, -0.05)],
  ],
  enter: [
    [0.7, pose([17, 4.6, -20], [DX, 1.8, DZ], 52)],
    ['end', pose([DX - 1, 2.6, DZ + 1.2], [DX, 1.4, DZ - 0.6], 70, 0.2)],
  ],
};
const INTROS: Readonly<Record<string, Pose>> = {
  sticks: pose([-6, 7, 14], [-3, 2.5, -6], 60, 0.2),
  off: pose([0, 2.8, 1], [0, 2.5, -14], 68, 0.05),
  storage: pose([0.1, 2.6, -9], [2, 2.6, -24], 60),
  enter: pose([10, 7, -12], [DX, 1.8, DZ], 56, -0.1),
};

export const memory: MakeWorld = () => {
  const scene = new T.Scene();
  scene.background = new T.Color('#03050a');
  scene.fog = new T.FogExp2('#03060d', 0.035);
  scene.environment = roomEnv;
  const near = new T.PointLight(RAM, 60, 30, 1.6);
  const far = new T.PointLight(STORAGE, 160, 40, 1.5);
  const rim = new T.DirectionalLight('#6f9dff', 1.1);
  far.position.set(24, 4, -26);
  rim.position.set(-6, 9, 4);
  const board = metal('#0a1512', 0.4, 0.5, { emissive: '#ffffff', emissiveMap: circuit('#0c5a44', '#1c9d78') });
  const floor = new T.Mesh(new T.PlaneGeometry(120, 120), board);
  floor.rotation.x = -Math.PI / 2;
  scene.add(near, far, rim, floor);
  addParts(scene);
  addSticks(scene);
  const bits = addBits(scene);
  const stored = addStorage(scene);
  const packets = instanced(new T.BoxGeometry(0.06, 0.05, 1), white(), PACKETS);
  scene.add(packets);

  return {
    scene,
    intro: (shot) => INTROS[shot] ?? pose([-13, 5.5, 25], [-2, 1.5, 6], 62, -0.25),
    move: (shot) => MOVES[shot] ?? MOVES['fly']!,
    frame({ t, since }: Clock, camera) {
      const d = since('off');
      const live = d < 0 ? 1 : 0;
      const flicker = d >= 0 && d < 0.45 ? (rnd(Math.floor(t * 30)) > 0.45 ? 0.7 : 0.05) : 0;
      const lit = live + flicker;
      board.emissiveIntensity = 0.08 + 1.5 * lit;
      near.intensity = 16 * lit + 0.4;
      near.position.set(camera.position.x, 4.5, Math.min(camera.position.z - 5, -2));
      rim.intensity = 0.7 + 0.5 * live;
      scene.environmentIntensity = 0.1 + 0.12 * live;
      moveBits(bits, t, d);
      for (let i = 0; i < STORE_BITS; i++) {
        tint(stored, i, STORAGE, rnd(i * 7) > 0.4 ? 1.5 + 0.8 * Math.sin(t * 4 + i * 0.05) : 0.12);
      }
      for (let i = 0; i < PACKETS; i++) {
        const x = (rnd(i) - 0.5) * 46;
        const z = 30 - ((t * (18 + 30 * rnd(i * 3)) + rnd(i * 5) * 80) % 80);
        const along = i % 2 === 1;
        put(packets, i, along ? x : z, 0.05, along ? z : x - 6, { sz: 1.6, sy: 1, ry: along ? 0 : Math.PI / 2 });
        tint(packets, i, RAM, 2.6 * lit);
      }
      touch(stored, packets);
      return 0.6;
    },
  };
};

/** 메모리 주위의 잡다한 부품. */
function addParts(scene: T.Scene): void {
  const count = 520;
  const boxes = instanced(new T.BoxGeometry(1, 1, 1), metal('#11151d', 0.5, 0.35), count);
  const cans = instanced(new T.CylinderGeometry(0.5, 0.5, 1, 20), metal('#aab4c4', 1, 0.25), 160);
  let can = 0;
  for (let i = 0; i < count; i++) {
    let x = (rnd(i) - 0.5) * 90;
    const z = (rnd(i + 999) - 0.5) * 90 - 8;
    if (Math.abs(x) < 5.4) {
      x += x < 0 ? -6 : 6;
    }
    if (x > 14 && x < 36 && z < -14 && z > -40) {
      x += 24;
    }
    const big = rnd(i * 3) > 0.9;
    put(boxes, i, x, 0.15, z, { sx: big ? 3 : 0.4 + rnd(i * 5), sy: big ? 0.5 : 0.35, sz: big ? 3 : 0.4 + rnd(i * 7) });
    if (can < 160 && !big) {
      put(cans, can++, x + 1.4, 0.6, z + 0.9, { sx: 0.7, sy: 1.2, sz: 0.7 });
    }
  }
  scene.add(boxes, cans);
}

const chipZ = (i: number) => -10 - LENGTH / 2 + 1.6 + i * 2.85;

function addSticks(scene: T.Scene): void {
  const boards = instanced(new T.BoxGeometry(0.14, TALL, LENGTH), metal('#07231b', 0.3, 0.45), 4);
  const slots = instanced(new T.BoxGeometry(0.6, 0.5, LENGTH + 1.4), metal('#0c0e13', 0.3, 0.5), 4);
  const chips = instanced(new T.BoxGeometry(0.16, 2.5, 2.2), metal('#0b0d12', 0.55, 0.28), 4 * CHIPS * 2);
  const pins = instanced(new T.BoxGeometry(0.17, 0.35, 0.09), metal('#ffcf6b', 1, 0.25), 4 * 120);
  STICKS.forEach((x, k) => {
    put(boards, k, x, 0.4 + TALL / 2, -10);
    put(slots, k, x, 0.25, -10);
    for (let i = 0; i < CHIPS; i++) {
      put(chips, (k * CHIPS + i) * 2, x - 0.14, 2.75, chipZ(i));
      put(chips, (k * CHIPS + i) * 2 + 1, x + 0.14, 2.75, chipZ(i));
    }
    for (let i = 0; i < 120; i++) {
      put(pins, k * 120 + i, x, 0.62, -10 - LENGTH / 2 + 0.3 + i * 0.215);
    }
  });
  scene.add(boards, slots, chips, pins);
}

interface Bits {
  readonly mesh: T.InstancedMesh;
  /** x, y, z, 어느 쪽 면(-1, 1). */
  readonly home: readonly (readonly [number, number, number, number])[];
}

/** 칩 겉에 떠 있는 비트. */
function addBits(scene: T.Scene): Bits {
  const home: [number, number, number, number][] = [];
  for (const x of STICKS) {
    for (const side of [-1, 1]) {
      for (let c = 0; c < CHIPS; c++) {
        for (let a = 0; a < 9; a++) {
          for (let b = 0; b < 8; b++) {
            home.push([x + side * 0.27, 1.72 + a * 0.257, chipZ(c) - 0.9 + b * 0.257, side]);
          }
        }
      }
    }
  }
  const mesh = instanced(new T.BoxGeometry(0.05, 0.13, 0.13), white(), home.length);
  scene.add(mesh);
  return { mesh, home };
}

/** 켜져 있으면 깜빡이고, 꺼지면 붉게 쏟아진다. */
function moveBits({ mesh, home }: Bits, t: number, off: number): void {
  home.forEach(([hx, hy, hz, side], i) => {
    const wave = 0.5 + 0.5 * Math.sin(t * 7 + hz * 1.3 + rnd(i) * 5);
    const on = rnd(i + Math.floor(t * 5 + rnd(i * 3) * 7) * 13) > 0.42 ? 1 : 0.16;
    const f = off - 0.12 - rnd(i * 5) * 0.7;
    if (f <= 0) {
      put(mesh, i, hx, hy, hz);
      tint(mesh, i, RAM, (0.35 + 0.8 * wave) * on);
      return;
    }
    const spin = f * (4 + 6 * rnd(i * 2));
    put(mesh, i, hx + side * (0.9 + rnd(i) * 2) * f, Math.max(0.1, hy + 1.1 * f - 3.4 * f * f), hz + (rnd(i * 9) - 0.5) * 5 * f, {
      sx: Math.max(clamp(1.4 - f * 0.9), 0.001),
      rx: spin,
      ry: spin * 0.7,
    });
    tint(mesh, i, f > 0.1 ? '#ff5a4a' : RAM, 1.5 * clamp(1 - f / 1.1), [RAM, clamp(1 - f * 2.2)]);
  });
  touch(mesh);
}

function addStorage(scene: T.Scene): T.InstancedMesh {
  const body = new T.Mesh(new T.BoxGeometry(15, 0.5, 9), metal('#1a1208', 0.5, 0.35));
  body.position.set(DX, 1.2, DZ);
  const edge = new T.Mesh(new T.BoxGeometry(15.2, 0.06, 9.2), glow(STORAGE, 1.6));
  edge.position.set(DX, 1.02, DZ);
  const chips = instanced(new T.BoxGeometry(4, 0.6, 3.2), metal('#0c0d12', 0.6, 0.25), 6);
  const chipAt = (q: number) => [DX - 4.8 + (q % 3) * 4.8, DZ - 2.1 + Math.floor(q / 3) * 4.2] as const;
  for (let i = 0; i < 6; i++) {
    put(chips, i, chipAt(i)[0], 1.7, chipAt(i)[1]);
  }
  const bits = instanced(new T.BoxGeometry(0.2, 0.06, 0.2), white(), STORE_BITS);
  for (let i = 0; i < STORE_BITS; i++) {
    const [x, z] = chipAt(Math.floor(i / 250));
    const u = i % 250;
    put(bits, i, x - 1.55 + (u % 14) * 0.24, 2.04, z - 1.3 + Math.floor(u / 14) * 0.155, { sx: 0.8, sy: 1, sz: 0.5 });
  }
  scene.add(body, edge, chips, bits);
  return bits;
}
