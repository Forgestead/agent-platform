import * as T from 'three';

import { glow, instanced, io, pose, put, rnd, tint, touch, white } from '../kit.ts';
import type { MakeWorld } from '../world.ts';

/** 데이터의 물결 속을 나는 추상 장면. 숫자나 물음을 크게 띄울 때 쓴다. 샷: rush(빠르게), slow(느리게), burst(빛이 터진다). */

const CUBES = 2600;
const LINES = 420;
const DEPTH = 150;

const HERE = pose([0, 0, 0], [0, 0, -20], 74);

export const stream: MakeWorld = (data) => {
  const scene = new T.Scene();
  scene.background = new T.Color('#03040a');
  scene.fog = new T.FogExp2('#04060f', 0.02);
  const cubes = instanced(new T.BoxGeometry(0.34, 0.34, 0.34), white(), CUBES);
  const lines = instanced(new T.BoxGeometry(0.03, 0.03, 5), white(), LINES);
  const core = new T.Mesh(new T.SphereGeometry(2.4, 40, 30), glow(data.color, 0.6, { fog: false, transparent: true, opacity: 0.5 }));
  core.position.z = -120;
  scene.add(cubes, lines, core);
  const other = '#ffffff';

  return {
    scene,
    intro: () => pose([0, 0, 0], [0, 0, -20], 96, 0.5),
    move: (shot) => [
      [0.8, pose([0.3, 0.2, 0], [0.5, 0, -20], shot === 'rush' ? 86 : 70, 0.12)],
      ['end', { ...HERE, roll: -0.16 }],
    ],
    frame({ t, since }) {
      const far = travel(data, t);
      const burst = since('burst');
      const flash = burst < 0 ? 0 : Math.exp(-burst * 1.6);
      for (let i = 0; i < CUBES; i++) {
        const a = rnd(i) * Math.PI * 2 + far * 0.004;
        const r = 5 + 11 * rnd(i * 3) ** 1.4 + (burst < 0 ? 0 : (1 - Math.exp(-burst * 2)) * 6 * rnd(i * 17));
        const z = -(DEPTH - ((far + rnd(i * 5) * DEPTH) % DEPTH));
        put(cubes, i, Math.cos(a) * r, Math.sin(a) * r * 0.7, z, { sx: 0.4 + 1.2 * rnd(i * 7), rx: t * rnd(i) + i, ry: t * 0.7 + i });
        const on = rnd(i + Math.floor(t * 3 + rnd(i) * 9) * 11) > 0.35 ? 1 : 0.2;
        tint(cubes, i, rnd(i * 13) > 0.85 ? other : data.color, (0.5 + 1.1 * rnd(i * 19) + 2 * flash) * on);
      }
      for (let i = 0; i < LINES; i++) {
        const a = rnd(i * 23) * Math.PI * 2;
        const r = 3.5 + 9 * rnd(i * 29);
        const z = -(DEPTH - ((far * 1.7 + rnd(i * 31) * DEPTH) % DEPTH));
        put(lines, i, Math.cos(a) * r, Math.sin(a) * r * 0.7, z, { sx: 1, sy: 1, sz: 1 + 2 * rnd(i) });
        tint(lines, i, data.color, 1.5 + 1.2 * flash);
      }
      core.scale.setScalar(1 + 0.1 * Math.sin(t * 2.4) + 4 * flash);
      touch(cubes, lines);
      return 0.65 + 0.2 * flash;
    },
  };
};

/** 장면 시작부터 날아온 거리. 박자의 샷마다 빠르기가 다르고, 바뀔 때 부드럽게 이어진다. */
function travel(data: Parameters<MakeWorld>[0], t: number): number {
  const speed = (at: number) => {
    let v = 26;
    let before = 60;
    for (const b of data.beats) {
      if (at >= b.start) {
        before = v;
        v = b.shot === 'rush' ? 62 : b.shot === 'slow' ? 9 : b.shot === 'burst' ? 20 : v;
        before = before + (v - before) * io((at - b.start) / 0.8);
      }
    }
    return at < data.beats[0]!.start ? 60 : before;
  };
  const steps = 160;
  const dt = (t - data.start) / steps;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    sum += speed(data.start + (i + 0.5) * dt) * dt;
  }
  return sum + 40;
}
