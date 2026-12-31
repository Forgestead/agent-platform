import * as T from 'three';

import { circuit, glow, instanced, io, lerp, metal, type Pose, pose, put, rnd, roomEnv, texture, tint, touch, white } from '../kit.ts';
import type { Clock, MakeWorld, Move } from '../world.ts';

/**
 * 낸드 플래시 칩. 위는 칩 겉의 도시, 아래(`CY`)는 전자를 가두는 칸의 층이다.
 * 샷: fly, dive(도시에서 칸으로 뛰어든다), cell, fill(전자가 들어간다), off(전원이 꺼져도 남는다), many.
 */

const VIOLET = '#8f5bff';
const ELECTRON = '#35c8ff';
const CITY = 64;
const PACKETS = 160;
const CY = -46;
const [NX, NY, NZ] = [21, 9, 6];
const CELLS = NX * NY * NZ;
/** 칸마다 든 전자와, 가운데 칸에 들어가는 전자(꼬리 여섯). */
const PER_CELL = 9;
const HERO = 60;
const TRAIL = 6;

const MOVES: Readonly<Record<string, Move>> = {
  fly: [
    [1.1, pose([-24, 5, 17], [-6, 1.6, 2], 74, -0.3)],
    ['end', pose([-9, 4.4, 10.5], [0, 0, -1], 72, 0.3)],
  ],
  dive: [
    [0.7, pose([0.1, 7.5, 1.6], [0, -8, 0], 66, 0.1)],
    [1.4, pose([0, -6, 0.3], [0, -30, 0], 88, 0.5)],
    [1.95, pose([0, -27, 4], [0, -44, -2], 84, 0.2)],
    [2.8, pose([-9, CY + 3.2, 13], [0, CY, 0], 56, -0.1)],
    ['end', pose([-6, CY + 2, 9.4], [0, CY - 0.1, 0], 50, -0.04)],
  ],
  cell: [
    [1, pose([-6, CY + 2.2, 9.6], [0, CY, 0], 52, -0.06)],
    ['end', pose([-3.6, CY + 0.9, 7.2], [0, CY - 0.3, 0], 46)],
  ],
  fill: [
    [0.6, pose([-1.2, CY - 0.9, 6.6], [0, CY - 0.7, 0], 46, 0.03)],
    ['end', pose([2.6, CY + 0.5, 5.4], [0, CY - 0.25, 0], 46, -0.03)],
  ],
  off: [
    [0.6, pose([2.2, CY + 0.6, 5], [0, CY, 0], 44)],
    ['end', pose([1.2, CY + 0.7, 7], [0, CY, 0], 48)],
  ],
  many: [
    [1, pose([-5, CY + 2.4, 13], [0, CY + 0.4, 0], 56, 0.04)],
    ['end', pose([-20, CY + 7, 34], [0, CY + 1, 0], 62, 0.1)],
  ],
};
const DEEP = pose([-12, CY + 4.5, 17], [0, CY, 0], 58, -0.12);
const INTROS: Readonly<Record<string, Pose>> = {
  dive: pose([-14, 9, 15], [0, 0, 0], 66, 0.3),
  cell: DEEP,
  fill: pose([-4, CY + 0.6, 9], [0, CY - 0.5, 0], 50),
  off: pose([3.4, CY + 1, 6.6], [0, CY, 0], 48, 0.05),
  many: pose([-1, CY + 0.8, 7], [0, CY, 0], 50),
};

export const chip: MakeWorld = () => {
  const scene = new T.Scene();
  scene.background = new T.Color('#04030b');
  const fog = new T.FogExp2('#07041a', 0.02);
  scene.fog = fog;
  scene.environment = roomEnv;
  const top = addCity(scene);
  const deep = addCells(scene);
  const lamp = new T.PointLight('#9a6bff', 120, 60, 1.4);
  const inside = new T.PointLight(ELECTRON, 0, 9, 1.4);
  const sun = new T.DirectionalLight('#7d92ff', 1);
  sun.position.set(5, 10, 6);
  inside.position.set(0, CY, 0.4);
  scene.add(lamp, inside, sun);

  return {
    scene,
    intro: (shot) => INTROS[shot] ?? pose([-46, 15, 40], [-14, 0, 4], 58, 0.35),
    move: (shot) => MOVES[shot] ?? MOVES['fly']!,
    frame(clock, camera) {
      const { t, since } = clock;
      const d = since('off');
      const dark = d < 0 ? 0 : d < 0.4 ? (rnd(Math.floor(t * 30)) > 0.5 ? 1 : 0.2) : 1;
      const lit = 1 - dark;
      const above = camera.position.y > -24;
      for (const m of top.meshes) {
        m.visible = above;
      }
      for (const m of deep.meshes) {
        m.visible = !above || camera.position.y < 0;
      }
      fog.density = above ? 0.02 : 0.024 - 0.006 * io((since('many') - 0.8) / 2);
      lamp.position.set(camera.position.x + 3, above ? 8 : camera.position.y + 4, camera.position.z - 2);
      lamp.intensity = (above ? 130 : 90) * lit + 3;
      sun.intensity = 0.15 + 0.9 * lit;
      scene.environmentIntensity = 0.06 + (above ? 0.42 : 0.2) * lit;
      if (above) {
        lightCity(top, t);
      }
      if (deep.meshes[0]!.visible) {
        inside.intensity = 14 * moveElectrons(deep, clock, lit) + 2;
      }
      return 0.6;
    },
  };
};

interface City {
  readonly meshes: readonly T.Object3D[];
  readonly roofs: T.InstancedMesh;
  readonly packets: T.InstancedMesh;
  readonly blocks: readonly (readonly [number, number])[];
}

function addCity(scene: T.Scene): City {
  const count = CITY * CITY;
  const towers = instanced(new T.BoxGeometry(1, 1, 1), metal('#120f22', 0.8, 0.28), count);
  const roofs = instanced(new T.BoxGeometry(1, 0.03, 0.08), white(), count * 2);
  const blocks: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const gx = (i % CITY) - CITY / 2;
    const gz = Math.floor(i / CITY) - CITY / 2;
    const x = gx * 1.5 + Math.floor(gx / 8) * 1.6;
    const z = gz * 1.5 + Math.floor(gz / 8) * 1.6;
    const tall = 0.5 + Math.floor(rnd(Math.floor(gx / 8) * 31 + Math.floor(gz / 8) * 17) * 3) * 0.8 + rnd(i) * 0.5;
    // 가운데는 뛰어드는 구멍
    const hole = Math.hypot(x, z) < 2.6;
    blocks.push([x, z]);
    put(towers, i, x, hole ? -90 : tall / 2, z, { sx: 1.2, sy: tall, sz: 1.2 });
    put(roofs, i * 2, x, hole ? -90 : tall + 0.02, z - 0.25);
    put(roofs, i * 2 + 1, x, hole ? -90 : tall + 0.02, z + 0.25);
  }
  const floor = new T.Mesh(
    new T.RingGeometry(2.4, 90, 60),
    metal('#0a0818', 0.6, 0.5, { emissive: '#fff', emissiveMap: circuit('#3a1f86', '#6d43d8') }),
  );
  floor.rotation.x = -Math.PI / 2;
  const packets = instanced(new T.BoxGeometry(0.07, 0.05, 1.6), white(), PACKETS);
  const ring = new T.TorusGeometry(2.55, 0.05, 10, 80);
  const rings = Array.from({ length: 9 }, (_, i) => {
    const m = new T.Mesh(ring, glow(i % 2 === 1 ? ELECTRON : VIOLET, 2.2));
    m.rotation.x = Math.PI / 2;
    m.position.y = -i * 2.2;
    return m;
  });
  const shaft = new T.Mesh(new T.CylinderGeometry(2.7, 2.7, 20, 60, 1, true), metal('#0c0a1c', 0.8, 0.3, { side: T.BackSide }));
  shaft.position.y = -10;
  scene.add(towers, roofs, floor, packets, shaft, ...rings);
  return { meshes: [towers, roofs, floor, packets], roofs, packets, blocks };
}

function lightCity({ roofs, packets, blocks }: City, t: number): void {
  blocks.forEach(([x, z], i) => {
    const wave = Math.max(0, Math.sin(Math.hypot(x - 4, z) * 0.35 - t * 6));
    const on = rnd(i + Math.floor(t * 4 + rnd(i) * 5) * 7) > 0.5 ? 1 : 0.15;
    const color = rnd(i * 13) > 0.72 ? ELECTRON : VIOLET;
    tint(roofs, i * 2, color, (0.7 + 3.4 * wave ** 3) * on);
    tint(roofs, i * 2 + 1, color, (0.7 + 3.4 * wave ** 3) * on);
  });
  for (let i = 0; i < PACKETS; i++) {
    const lane = (Math.floor(rnd(i) * 8) - 4) * 13.6 - 1.55;
    const along = ((t * (30 + 40 * rnd(i * 3)) + rnd(i * 5) * 120) % 120) - 60;
    const v = i % 2 === 1;
    put(packets, i, v ? lane : along, 0.12, v ? -along : lane, { sy: 1, sz: 1.8, ry: v ? 0 : Math.PI / 2 });
    tint(packets, i, i % 3 === 0 ? '#ff7bd5' : ELECTRON, 3);
  }
  touch(roofs, packets);
}

interface Cells {
  readonly meshes: readonly T.Object3D[];
  readonly bars: T.InstancedMesh;
  readonly electrons: T.InstancedMesh;
  readonly hero: T.InstancedMesh;
  readonly at: readonly (readonly [number, number, number])[];
  readonly center: number;
}

function addCells(scene: T.Scene): Cells {
  const at: [number, number, number][] = [];
  for (let y = 0; y < NY; y++) {
    for (let z = 0; z < NZ; z++) {
      for (let x = 0; x < NX; x++) {
        at.push([(x - 10) * 5.2, CY + (y - 4) * 5.4, -z * 5]);
      }
    }
  }
  const glass = instanced(
    new T.BoxGeometry(3.6, 1.25, 2.2),
    new T.MeshPhysicalMaterial({
      color: '#6b3dff',
      metalness: 0.1,
      roughness: 0.12,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      emissive: '#5a2cff',
      emissiveIntensity: 0.1,
      side: T.DoubleSide,
    }),
    CELLS,
  );
  const bars = instanced(new T.BoxGeometry(1, 1, 1), white(), CELLS * 8);
  const slabs = instanced(new T.BoxGeometry(4.2, 0.22, 2.7), metal('#1a1730', 0.7, 0.3), CELLS * 2);
  at.forEach(([x, y, z], i) => {
    put(glass, i, x, y, z);
    [-1, 1].forEach((a, p) =>
      [-1, 1].forEach((b, q) => {
        put(bars, i * 8 + p * 2 + q, x, y + a * 0.625, z + b * 1.1, { sx: 3.6, sy: 0.035, sz: 0.035 });
        put(bars, i * 8 + 4 + p * 2 + q, x + a * 1.8, y, z + b * 1.1, { sx: 0.035, sy: 1.25, sz: 0.035 });
      }),
    );
    put(slabs, i * 2, x, y + 1.25, z);
    put(slabs, i * 2 + 1, x, y - 2.15, z);
  });
  const ball = texture(256, 256, (x) => {
    const g = x.createRadialGradient(100, 90, 4, 128, 128, 128);
    g.addColorStop(0, '#fff');
    g.addColorStop(0.35, '#b8c4d8');
    g.addColorStop(0.8, '#3d4a66');
    g.addColorStop(1, '#8fa8d8');
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
  });
  const electrons = instanced(new T.SphereGeometry(0.1, 14, 10), new T.MeshMatcapMaterial({ matcap: ball }), CELLS * PER_CELL);
  const hero = instanced(new T.SphereGeometry(0.115, 20, 14), new T.MeshMatcapMaterial({ matcap: ball }), HERO * TRAIL);
  scene.add(slabs, glass, bars, electrons, hero);
  const center = at.findIndex(([x, y, z]) => x === 0 && y === CY && z === 0);
  return { meshes: [glass, bars, slabs, electrons, hero], bars, electrons, hero, at, center };
}

/** 칸의 빛과 전자. 가운데 칸에 전자가 들어간 비율을 돌려준다. */
function moveElectrons({ bars, electrons, hero, at, center }: Cells, { t, since, at: when }: Clock, lit: number): number {
  const wave = io((since('many') - 0.2) / 1);
  at.forEach(([x, y, z], i) => {
    const main = i === center;
    for (let k = 0; k < 8; k++) {
      tint(bars, i * 8 + k, VIOLET, main ? 1.5 * lit + 0.9 : 0.42 * lit + 0.05);
    }
    const has = !main && rnd(i * 3) > 0.35;
    for (let k = 0; k < PER_CELL; k++) {
      const j = i * PER_CELL + k;
      if (!has) {
        put(electrons, j, 0, -500, 0);
        continue;
      }
      put(
        electrons,
        j,
        x + (rnd(j) - 0.5) * 3 + Math.sin(t * 1.6 + j) * 0.1,
        y + (rnd(j + 5) - 0.5) * 0.8 + Math.cos(t * 1.9 + j) * 0.07,
        z + (rnd(j + 9) - 0.5) * 1.6,
        { sx: 1 + 0.5 * wave },
      );
      tint(electrons, j, ELECTRON, 0.9 + 2.1 * wave);
    }
  });
  // 채우는 박자가 없이 전원이 꺼지거나 물러나는 장면이면 처음부터 들어 있다
  const go = when('fill') ?? (when('off') !== null || when('many') !== null ? -100 : Infinity);
  let filled = 0;
  for (let i = 0; i < HERO; i++) {
    for (let q = 0; q < TRAIL; q++) {
      const j = i * TRAIL + q;
      const tt = t - q * 0.022;
      const k = io((tt - go - i * 0.042) / 0.75);
      if (q === 0) {
        filled += k;
      }
      const x = lerp((rnd(i) - 0.5) * 3.6 + Math.sin(tt * 2 + i) * 0.25, (rnd(i * 5) - 0.5) * 3.1 + Math.sin(tt * 1.8 + i * 2) * 0.1, k);
      const y = lerp(-1.72 + 0.12 * Math.sin(tt * 3 + i * 1.7), (rnd(i * 7) - 0.5) * 0.85 + 0.05 * Math.cos(tt * 2.2 + i), k);
      const z = lerp((rnd(i * 11) - 0.5) * 2.2, (rnd(i * 13) - 0.5) * 1.6, k);
      const moving = k > 0.01 && k < 0.99;
      put(hero, j, x, CY + y, z, { sx: q === 0 ? 1 : moving ? 0.75 - q * 0.1 : 0.001 });
      tint(hero, j, ELECTRON, q === 0 ? 2.2 : 1, ['#fff', q === 0 ? 0.1 : 0]);
    }
  }
  touch(bars, electrons, hero);
  return filled / HERO;
}
