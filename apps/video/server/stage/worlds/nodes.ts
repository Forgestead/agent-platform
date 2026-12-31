import * as T from 'three';

import type { StageItem, StageScene } from '../data.ts';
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
import type { Clock, MakeWorld, Move } from '../world.ts';

/**
 * 어떤 주제에나 쓰는 장치들. 장치마다 이름이 있고 위에 데이터 블록이 쌓인다.
 * 샷: wide, item:N, fill(블록이 장치에 번갈아 날아든다), flow(이은 선으로 빛이 흐른다), fail:N(고장), rebuild:N(나머지가 되살린다), top.
 */

const RED = '#ff4d4d';
const PER_LINK = 14;
const DUST = 420;

interface Part {
  readonly item: StageItem;
  readonly at: T.Vector3;
  readonly group: T.Group;
  readonly rims: readonly T.MeshBasicMaterial[];
  readonly text: T.Group;
  readonly blocks: readonly Block[];
}

interface Block {
  readonly mesh: T.Group;
  readonly shell: T.MeshBasicMaterial;
  readonly glass: T.MeshStandardMaterial;
  readonly home: T.Vector3;
  /** 날아드는 차례(0~1). 장치에 번갈아 놓인다. */
  readonly order: number;
}

export const nodes: MakeWorld = (data) => {
  const scene = new T.Scene();
  scene.background = new T.Color('#04060c');
  scene.fog = new T.FogExp2('#050812', 0.013);
  scene.environment = roomEnv;
  scene.environmentIntensity = 0.35;
  const floorMap = circuit('#12305c', '#2a62b8');
  const floor = new T.Mesh(new T.PlaneGeometry(160, 160), metal('#070b14', 0.7, 0.42, { emissive: '#fff', emissiveMap: floorMap }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.02;
  const key = new T.DirectionalLight('#cfe0ff', 1.6);
  const lamp = new T.PointLight(data.color, 160, 60, 1.4);
  key.position.set(-6, 12, 9);
  scene.add(floor, key, lamp);

  const spots = layout(data);
  const parts = data.items.map((item, i) => addPart(scene, data, item, spots[i]!, i));
  const tall = Math.max(...parts.map((p) => Math.max(p.at.y + 2, ...p.blocks.map((b) => b.home.y + 0.6))));
  const wide = Math.max(3, ...parts.map((p) => Math.abs(p.at.x) + 2.4));
  const deep = Math.max(...parts.map((p) => p.at.z));
  const center = tall / 2;
  // 화면(16:9, 화각 46)에 너비와 높이가 모두 들어오는 거리
  const far = Math.max(wide * 1.5, tall * 1.6, 9) + deep + 2;
  lamp.position.set(0, tall + 4, 5);
  const links = addLinks(scene, data, parts);
  const dust = instanced(new T.BoxGeometry(0.05, 0.05, 0.05), white(), DUST);
  scene.add(dust);

  const overview = (k: number): Pose =>
    pose([lerp(-0.42, 0.3, k) * far, center + 2.4 - k * 0.7, far * lerp(1, 0.94, k)], [0, center - 1.7, 0], 46);
  const close = (i: number | null): Move => {
    const p = parts[clamp(i ?? 0, 0, parts.length - 1)]!.at;
    // 아래 3분의 1은 얹는 글의 자리다. 이름이 그 위에 오고 쌓은 블록의 꼭대기까지 들어오게 물러난다
    const high = data.layout === 'stack' ? 2 : tall;
    const half = Math.max(4.6, (high + 1.8) / 1.15);
    const back = half / Math.tan((24 * Math.PI) / 180);
    const look = p.y + half * 0.32 - 1.6;
    return [
      [1.1, pose([p.x - 4, p.y + 2.9, p.z + back], [p.x, look, p.z], 48, -0.03)],
      ['end', pose([p.x + 2.6, p.y + 2.4, p.z + back * 0.9], [p.x, look, p.z], 48, 0.03)],
    ];
  };
  const everything: Move = [
    [1.2, overview(0)],
    ['end', overview(1)],
  ];

  return {
    scene,
    intro: () => pose([-far * 0.9, tall + 6, far * 1.35], [0, center, 0], 58, 0.2),
    move(shot, target) {
      if (shot === 'item' || ((shot === 'fail' || shot === 'rebuild') && parts.length > 5)) {
        return close(target);
      }
      if (shot === 'top') {
        return [
          [1.2, pose([-3, far * 1.15 + tall, far * 0.45], [0, 0, 0], 48, 0.1)],
          ['end', pose([3, far * 1.05 + tall, far * 0.35], [0, 0, 0], 48, -0.05)],
        ];
      }
      return everything;
    },
    frame(clock, camera) {
      const { t } = clock;
      parts.forEach((p, i) => framePart(p, i, clock, data, camera));
      frameLinks(links, parts, clock, data.color);
      for (let i = 0; i < DUST; i++) {
        const y = (rnd(i * 3) * 16 + t * (0.2 + rnd(i) * 0.5)) % 16;
        put(dust, i, (rnd(i) - 0.5) * 60, y, (rnd(i * 7) - 0.5) * 50, { sx: 0.6 + rnd(i * 9) });
        tint(dust, i, data.color, 0.5 + 0.8 * rnd(i * 11));
      }
      touch(dust);
      return 0.5;
    },
  };
};

/** 장치의 자리(칸 바닥 가운데). */
function layout({ items, layout: kind }: StageScene): T.Vector3[] {
  const n = items.length;
  const mid = (n - 1) / 2;
  if (kind === 'stack') {
    return items.map((_, i) => new T.Vector3(0, (n - 1 - i) * 3, 0));
  }
  if (kind === 'ring') {
    const r = Math.max(5.5, n * 1.15);
    return items.map((_, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      return new T.Vector3(Math.cos(a) * r * 1.25, 0, Math.sin(a) * r * 0.8);
    });
  }
  if (kind === 'grid') {
    const cols = Math.ceil(Math.sqrt(n * 1.6));
    const rows = Math.ceil(n / cols);
    return items.map((_, i) => {
      const row = Math.floor(i / cols);
      const inRow = row === rows - 1 ? n - row * cols : cols;
      return new T.Vector3(((i % cols) - (inRow - 1) / 2) * 5.4, 0, (row - (rows - 1) / 2) * 6);
    });
  }
  return items.map((_, i) => new T.Vector3((i - mid) * 5, 0, 0));
}

function addPart(scene: T.Scene, data: StageScene, item: StageItem, at: T.Vector3, index: number): Part {
  const group = new T.Group();
  group.position.copy(at);
  const rims = body(group, item);
  const side = data.layout === 'stack';
  const text = new T.Group();
  const name = labelPlane(item.label, 4.4, 0.8);
  text.add(name);
  if (item.sub !== '') {
    const sub = labelPlane(item.sub, 4.4, 0.5, { color: item.color, weight: 600 });
    sub.position.y = -0.62;
    text.add(sub);
  }
  text.position.copy(at).add(side ? new T.Vector3(4.9, 1, 0) : new T.Vector3(0, item.sub === '' ? 0.35 : 0.85, 2.7));
  scene.add(group, text);
  const most = Math.max(...data.items.map((o) => o.blocks.length));
  const blocks = item.blocks.map((label, k) =>
    addBlock(scene, label, item.color, {
      home: side ? new T.Vector3(-3 - k * 1.55, at.y + 0.9, 0) : new T.Vector3(at.x, at.y + 2.45 + k * 0.95, at.z),
      order: (k * data.items.length + index) / (most * data.items.length),
    }),
  );
  return { item, at, group, rims, text, blocks };
}

/** 장치의 모양. 빛나는 테두리의 재료를 돌려준다. */
function body(group: T.Group, item: StageItem): T.MeshBasicMaterial[] {
  const rim = glow(item.color, 2);
  const add = (geometry: T.BufferGeometry, material: T.Material, y: number, z = 0) => {
    const m = new T.Mesh(geometry, material);
    m.position.set(0, y, z);
    group.add(m);
    return m;
  };
  const dark = metal('#141a28', 0.75, 0.3);
  if (item.shape === 'disk') {
    for (const y of [0.35, 0.95, 1.55]) {
      add(new T.CylinderGeometry(1.65, 1.65, 0.42, 72), metal('#9aa6ba', 1, 0.2), y);
      add(new T.CylinderGeometry(1.68, 1.68, 0.06, 72), rim, y + 0.24);
    }
    add(new T.CylinderGeometry(0.35, 0.35, 2, 32), metal('#dfe5ee', 1, 0.2), 0.98);
  } else if (item.shape === 'chip') {
    add(new T.BoxGeometry(3.2, 0.5, 3.2), dark, 0.9);
    add(new T.BoxGeometry(1.7, 0.12, 1.7), rim, 1.2);
    const pins = instanced(new T.BoxGeometry(0.14, 0.9, 0.14), metal('#ffcf6b', 1, 0.25), 40);
    for (let i = 0; i < 40; i++) {
      const along = -1.4 + (i % 10) * 0.311;
      const edge = Math.floor(i / 10);
      put(pins, i, edge < 2 ? along : edge === 2 ? -1.62 : 1.62, 0.45, edge < 2 ? (edge === 0 ? -1.62 : 1.62) : along);
    }
    group.add(pins);
  } else if (item.shape === 'server') {
    add(new T.BoxGeometry(2.9, 1.95, 2.4), dark, 0.98);
    for (let i = 0; i < 4; i++) {
      add(new T.BoxGeometry(2.6, 0.32, 0.06), metal('#222b3f', 0.6, 0.35), 0.32 + i * 0.45, 1.22);
      add(new T.BoxGeometry(0.9, 0.07, 0.05), rim, 0.32 + i * 0.45, 1.27);
    }
  } else {
    add(new T.BoxGeometry(3, 1.6, 2.2), dark, 0.85);
    add(new T.BoxGeometry(3.08, 0.07, 2.28), rim, 1.62);
    add(new T.BoxGeometry(3.08, 0.07, 2.28), rim, 0.1);
  }
  return [rim];
}

function addBlock(scene: T.Scene, label: string, color: string, spot: Pick<Block, 'home' | 'order'>): Block {
  const mesh = new T.Group();
  const glass = metal('#10192c', 0.3, 0.25, { emissive: new T.Color(color), emissiveIntensity: 0.28 });
  const shell = glow(color, 1.7);
  const [w, h, d] = [1.45, 0.78, 1.3];
  mesh.add(new T.Mesh(new T.BoxGeometry(w, h, d), glass));
  mesh.add(new T.LineSegments(new T.EdgesGeometry(new T.BoxGeometry(w + 0.02, h + 0.02, d + 0.02)), shell));
  const text = textPlane(label, w * 0.94, h * 0.78);
  text.position.z = d / 2 + 0.03;
  mesh.add(text);
  scene.add(mesh);
  return { mesh, shell, glass, ...spot };
}

function framePart(p: Part, index: number, clock: Clock, data: StageScene, camera: T.PerspectiveCamera): void {
  const { t, since } = clock;
  const appear = ex((t - data.start - index * 0.09) / 0.7);
  p.group.position.y = p.at.y - (1 - appear) * 3;
  p.group.scale.setScalar(0.4 + 0.6 * appear);
  faceCamera(p.text, camera);
  p.text.visible = appear > 0.5;

  const failed = since(`fail:${index}`);
  const healed = since(`rebuild:${index}`);
  const heal = io((healed - 0.8) / 1.2);
  const down = failed < 0 ? 0 : 1 - heal;
  const flicker = failed >= 0 && failed < 0.6 && rnd(Math.floor(t * 30)) > 0.5 ? 1 : 0;
  const focus = since(`item:${index}`) >= 0 && since(`item:${index}`) < 4 ? 1 : 0;
  for (const rim of p.rims) {
    rim.color.set(p.item.color).lerp(new T.Color(RED), down > 0.5 ? 1 : 0);
    rim.color.multiplyScalar(down > 0 ? 0.35 + flicker * 3 + heal * 1.6 : 1.7 + 0.25 * Math.sin(t * 3 + index) + focus * 0.8);
  }
  p.group.rotation.z = down * 0.07 * Math.min(1, Math.max(0, failed) * 4);
  frameBlocks(p, clock, data, failed, healed);
}

function frameBlocks(p: Part, clock: Clock, data: StageScene, failed: number, healed: number): void {
  const { t, since, at } = clock;
  const start = at('fill') ?? data.start - 10;
  const length = fillLength(data, start);
  p.blocks.forEach((b, k) => {
    const go = start + b.order * length;
    const inn = io((t - go) / 0.55);
    const from = new T.Vector3(b.home.x * 0.2, b.home.y + 9, 11);
    b.mesh.visible = inn > 0.001;
    b.mesh.position.lerpVectors(from, b.home, inn);
    b.mesh.position.y += Math.sin(inn * Math.PI) * 1.5;
    b.mesh.rotation.set((1 - inn) * 3, (1 - inn) * 4, 0);
    b.mesh.scale.setScalar(1);
    let bright = 1.3 + 3 * Math.exp(-Math.max(0, t - go - 0.45) * 5);
    let color = p.item.color;
    if (failed >= 0) {
      const f = failed - 0.15 - k * 0.07;
      const back = io((healed - 0.7 - k * 0.22) / 0.5);
      const gone = clamp(f / 0.7) * (1 - back);
      if (f > 0) {
        b.mesh.scale.setScalar(Math.max(0.001, 1 - gone));
        b.mesh.position.y -= gone * gone * 2.5;
        b.mesh.rotation.z = gone * 1.5 * (k % 2 === 0 ? 1 : -1);
      }
      color = back > 0.5 ? p.item.color : f > 0 ? RED : p.item.color;
      bright = back > 0 ? 1.3 + 3 * (1 - back) : 2;
    }
    b.shell.color.set(color).multiplyScalar(bright);
    b.glass.emissive.set(color);
    b.glass.emissiveIntensity = 0.12 + 0.16 * bright;
  });
}

/** 블록이 다 날아드는 데 쓰는 시간: 그 박자의 대부분. */
function fillLength(data: StageScene, start: number): number {
  const beat = data.beats.find((b) => b.shot === 'fill');
  return beat === undefined ? 0.01 : clamp((beat.end - start) * 0.7, 0.6, 7);
}

interface Links {
  readonly pairs: readonly (readonly [number, number])[];
  readonly tubes: readonly T.MeshBasicMaterial[];
  readonly curves: readonly T.QuadraticBezierCurve3[];
  readonly packets: T.InstancedMesh;
}

function addLinks(scene: T.Scene, data: StageScene, parts: readonly Part[]): Links {
  // 되살리는 빛은 모든 장치에서 오므로 이은 선이 없어도 길은 있어야 한다. 그 길은 선을 보이지 않는다
  const rebuilt = new Set(
    data.beats.flatMap((b) => (b.shot?.startsWith('rebuild:') === true ? [Number(b.shot.slice('rebuild:'.length))] : [])),
  );
  const extra = [...rebuilt].flatMap((to) => parts.flatMap((_, from) => (from === to ? [] : [[from, to] as const])));
  const pairs = [...data.links, ...extra];
  const tubes: T.MeshBasicMaterial[] = [];
  const curves = pairs.map(([a, b], i) => {
    const from = parts[a]!.at.clone().setY(parts[a]!.at.y + 1);
    const to = parts[b]!.at.clone().setY(parts[b]!.at.y + 1);
    const middle = from.clone().lerp(to, 0.5);
    const reach = from.distanceTo(to);
    middle.add(data.layout === 'stack' ? new T.Vector3(-1.2 - reach * 0.2, 0, 2) : new T.Vector3(0, 0.4 + reach * 0.16, 1.6));
    const curve = new T.QuadraticBezierCurve3(from, middle, to);
    if (i < data.links.length) {
      const material = glow(data.color, 0.5, { transparent: true, opacity: 0.7 });
      tubes.push(material);
      scene.add(new T.Mesh(new T.TubeGeometry(curve, 40, 0.045, 8), material));
    }
    return curve;
  });
  const packets = instanced(new T.SphereGeometry(0.13, 12, 10), white(), Math.max(1, pairs.length * PER_LINK));
  scene.add(packets);
  return { pairs, tubes, curves, packets };
}

function frameLinks({ pairs, tubes, curves, packets }: Links, parts: readonly Part[], { t, since }: Clock, color: string): void {
  const flow = io(since('flow') / 0.5);
  tubes.forEach((m) => m.color.set(color).multiplyScalar(0.35 + 1.1 * flow));
  const spot = new T.Vector3();
  curves.forEach((curve, i) => {
    const [a, b] = pairs[i]!;
    const repair = i >= tubes.length ? since(`rebuild:${b}`) : -1;
    const broken = [a, b].some((n) => since(`fail:${n}`) >= 0 && since(`rebuild:${n}`) < 2);
    for (let k = 0; k < PER_LINK; k++) {
      const j = i * PER_LINK + k;
      const u = (t * 0.55 + k / PER_LINK + rnd(i) * 0.5) % 1;
      const on = i < tubes.length ? (broken ? 0 : flow) : repair >= 0 && repair < 2.6 ? 1 : 0;
      curve.getPoint(u, spot);
      put(packets, j, spot.x, spot.y, spot.z, { sx: Math.max(0.001, on * (0.6 + 0.4 * Math.sin(u * Math.PI))) });
      tint(packets, j, i < tubes.length ? color : parts[a]!.item.color, 2.6);
    }
  });
  if (curves.length === 0) {
    put(packets, 0, 0, -500, 0);
  }
  touch(packets);
}
