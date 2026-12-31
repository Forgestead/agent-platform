import * as T from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

import { planeBoxes } from './boxes.ts';
import { cameraKeys, clockAt, events, placeCamera } from './camera.ts';
import { actOf, IMPACTS, type StageScene, type TextBox } from './data.ts';
import { H, renderer, W } from './kit.ts';
import { drawOverlays, vignette } from './overlay.ts';
import type { MakeWorld, World } from './world.ts';
import { bars } from './worlds/bars.ts';
import { chip } from './worlds/chip.ts';
import { custom } from './worlds/custom.ts';
import { disk } from './worlds/disk.ts';
import { memory } from './worlds/memory.ts';
import { nodes } from './worlds/nodes.ts';
import { stream } from './worlds/stream.ts';

/**
 * 3D 장면의 그리개. 서버가 한 파일로 묶어 쪽에 싣고(`src/render/stage-bundle.ts`), 쪽의 `__seek` 가 `__stage.draw` 를 부른다.
 * 같은 시각이면 언제나 같은 모습이다(시계와 난수를 쓰지 않는다).
 */
const WORLDS: Readonly<Record<StageScene['kind'], MakeWorld>> = { memory, disk, chip, nodes, bars, stream, custom };

const camera = new T.PerspectiveCamera(50, W / H, 0.05, 400);
const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(W, H, { type: T.HalfFloatType, samples: 4 }));
const pass = new RenderPass(new T.Scene(), camera);
const bloom = new UnrealBloomPass(new T.Vector2(W / 2, H / 2), 0.55, 0.65, 0.85);
composer.addPass(pass);
composer.addPass(bloom);
composer.addPass(new OutputPass());

interface Ready {
  readonly data: StageScene;
  readonly world: World;
  readonly keys: ReturnType<typeof cameraKeys>;
  readonly events: ReadonlyMap<string, number>;
  readonly impacts: readonly number[];
}

const page = globalThis as unknown as {
  __WORLDS: Record<string, StageScene>;
  __stage: { ready: Promise<void>; draw: (id: string, t: number, canvas: HTMLCanvasElement) => void; boxes: () => readonly TextBox[] };
};
const scenes = new Map<string, Ready>();
/** 마지막에 그린 모습. */
let last: { readonly world: World; readonly over: readonly TextBox[] } | null = null;

function draw(id: string, t: number, canvas: HTMLCanvasElement): void {
  const s = scenes.get(id)!;
  placeCamera(camera, s.keys, t);
  bloom.strength = s.world.frame(clockAt(t, s.events, s.data.fits), camera);
  pass.scene = s.world.scene;
  composer.render();

  const x = canvas.getContext('2d')!;
  x.setTransform(1, 0, 0, 1, 0, 0);
  x.globalAlpha = 1;
  const hit = s.impacts.reduce((n, at) => (t < at ? n : n + Math.exp(-(t - at) * 7)), 0);
  x.drawImage(
    renderer.domElement,
    Math.sin(t * 95) * 18 * hit - 20 * hit,
    Math.cos(t * 83) * 14 * hit - 12 * hit,
    W + 40 * hit,
    H + 24 * hit,
  );
  // 빨려 드는 번짐: 장면의 처음과 끝
  const blur = Math.max(0, 1 - (t - s.data.start) / 0.4) + Math.max(0, 1 - Math.abs(s.data.end - t) / 0.32);
  if (blur > 0.02) {
    x.globalAlpha = 0.24;
    for (let i = 1; i <= 7; i++) {
      const q = 1 + 0.045 * i * blur;
      x.drawImage(canvas, (W - W * q) / 2, (H - H * q) / 2, W * q, H * q);
    }
    x.globalAlpha = 1;
  }
  if (s.data.grade !== null) {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, s.data.grade[0]);
    g.addColorStop(1, s.data.grade[1]);
    x.globalCompositeOperation = 'soft-light';
    x.globalAlpha = 0.42;
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
  }
  vignette(x);
  last = { world: s.world, over: drawOverlays(x, s.data, t) };
  for (const at of s.impacts) {
    const d = t - at;
    if (d >= 0 && d < 0.3) {
      x.fillStyle = `rgba(255,255,255,${0.5 * (1 - d / 0.3) ** 2})`;
      x.fillRect(0, 0, W, H);
    }
  }
}

/** 글꼴을 먼저 받는다. 캔버스와 글 판은 받지 않은 글꼴을 기다려 주지 않는다. */
async function prepare(): Promise<void> {
  await Promise.all([600, 700, 800].map((w) => document.fonts.load(`${w} 40px Pretendard`, '가A')));
  for (const [id, data] of Object.entries(page.__WORLDS)) {
    const world = WORLDS[data.kind](data);
    if (data.sky !== null) {
      world.scene.background = new T.Color(data.sky);
      world.scene.fog?.color.set(data.sky);
    }
    const at = events(data);
    const impacts = [...new Set([...at].filter(([name]) => IMPACTS.has(actOf(data.model, name))).map(([, when]) => when))];
    scenes.set(id, { data, world, keys: cameraKeys(data, world), events: at, impacts });
  }
}

/** 마지막에 그린 글의 자리. 영상 검증이 겹침과 잘림을 잰다. */
const boxes = () => (last === null ? [] : [...planeBoxes(last.world.scene, camera), ...last.over]);

page.__stage = { ready: prepare(), draw, boxes };
