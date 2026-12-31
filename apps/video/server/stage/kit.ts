import * as T from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/** 장면들이 함께 쓰는 셈과 재료. 모든 모습은 시각 t 의 순수 함수라 난수는 `rnd`(번호 -> 0~1)만 쓴다. */

/** 세로 영상(쇼츠)인가. 쪽이 먼저 적어 둔다(`page.ts`). */
export const TALL = (globalThis as unknown as { __TALL?: boolean }).__TALL === true;
export const W = TALL ? 1080 : 1920;
export const H = TALL ? 1920 : 1080;

export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
/** 부드럽게 들고 나는 0~1. */
export const io = (v: number) => {
  const k = clamp(v);
  return k * k * (3 - 2 * k);
};
/** 빠르게 들어와 천천히 멎는 0~1. */
export const ex = (v: number) => {
  const k = clamp(v);
  return k >= 1 ? 1 : 1 - Math.pow(2, -10 * k);
};
export const rnd = (n: number) => {
  const v = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
};

export const renderer = new T.WebGLRenderer({ preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setSize(W, H);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

/** 밝은 방(부품의 겉)과 어두운 스튜디오(거울 같은 원판에 비칠 띠 조명). */
export const roomEnv = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.02).texture;

/** 스스로 빛나는 재료. 세기가 1 을 넘으면 번진다. */
export const glow = (color: string, intensity = 1, options: T.MeshBasicMaterialParameters = {}) =>
  new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(intensity), ...options });

export const studioEnv = (() => {
  const scene = new T.Scene();
  scene.background = new T.Color('#020308');
  const strip = (x: number, y: number, z: number, w: number, h: number, color: string, k: number) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), glow(color, k, { side: T.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    scene.add(m);
  };
  strip(-9, 6, -8, 14, 1.6, '#ffa040', 5);
  strip(10, 5, -7, 10, 1.2, '#4d8dff', 6);
  strip(2, 9, 9, 16, 1, '#ffb868', 2.5);
  strip(-11, 3, 7, 7, 0.8, '#5aa0ff', 3.5);
  strip(0, 12, 0, 9, 9, '#8fb0ff', 1.1);
  return new T.PMREMGenerator(renderer).fromScene(scene, 0.015).texture;
})();

export const metal = (color: string, metalness = 0.6, roughness = 0.4, options: T.MeshStandardMaterialParameters = {}) =>
  new T.MeshStandardMaterial({ color, metalness, roughness, ...options });

export const white = () => new T.MeshBasicMaterial({ color: '#fff' });

export function instanced(geometry: T.BufferGeometry, material: T.Material, count: number): T.InstancedMesh {
  const mesh = new T.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  return mesh;
}

const matrix = new T.Matrix4();
const quaternion = new T.Quaternion();
const euler = new T.Euler();
const position = new T.Vector3();
const scale = new T.Vector3();
const color = new T.Color();

export interface Put {
  readonly sx?: number;
  readonly sy?: number;
  readonly sz?: number;
  readonly rx?: number;
  readonly ry?: number;
  readonly rz?: number;
}

export function put(mesh: T.InstancedMesh, i: number, x: number, y: number, z: number, o: Put = {}): void {
  const sx = o.sx ?? 1;
  quaternion.setFromEuler(euler.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0));
  mesh.setMatrixAt(i, matrix.compose(position.set(x, y, z), quaternion, scale.set(sx, o.sy ?? sx, o.sz ?? sx)));
}

/** 인스턴스의 색(세기를 곱한다). `mix` 는 섞을 색과 비율. */
export function tint(mesh: T.InstancedMesh, i: number, hex: string, intensity: number, mix?: readonly [string, number]): void {
  color.set(hex);
  if (mix !== undefined) {
    color.lerp(new T.Color(mix[0]), mix[1]);
  }
  mesh.setColorAt(i, color.multiplyScalar(intensity));
}

export function touch(...meshes: T.InstancedMesh[]): void {
  for (const m of meshes) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor !== null) {
      m.instanceColor.needsUpdate = true;
    }
  }
}

export function texture(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, repeat = 1): T.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const t = new T.CanvasTexture(canvas);
  t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  return t;
}

/** 회로 무늬(기판, 바닥). */
export function circuit(line: string, pad: string): T.CanvasTexture {
  return texture(
    1024,
    1024,
    (x) => {
      x.fillStyle = '#000';
      x.fillRect(0, 0, 1024, 1024);
      x.lineWidth = 3;
      x.strokeStyle = line;
      for (let i = 0; i < 210; i++) {
        let a = Math.floor(rnd(i) * 64) * 16;
        let b = Math.floor(rnd(i + 500) * 64) * 16;
        x.beginPath();
        x.moveTo(a, b);
        for (let k = 0; k < 4; k++) {
          const turn = (Math.floor(rnd(i * 9 + k) * 8) * Math.PI) / 4;
          const length = 32 + Math.floor(rnd(i * 7 + k) * 7) * 16;
          a += Math.round(Math.cos(turn)) * length;
          b += Math.round(Math.sin(turn)) * length;
          x.lineTo(a, b);
        }
        x.stroke();
        x.fillStyle = pad;
        x.beginPath();
        x.arc(a, b, 6, 0, 7);
        x.fill();
      }
    },
    6,
  );
}

/** 글을 적은 판. 자리에 맞게 글자를 줄인다. */
export function textPlane(text: string, w: number, h: number, options: { color?: string; weight?: number; plate?: boolean } = {}): T.Mesh {
  const px = 160;
  const cw = Math.round((w / h) * px);
  let filled = 1;
  const map = texture(cw, px, (x) => {
    let size = px * 0.78;
    const font = () => (x.font = `${options.weight ?? 800} ${size}px Pretendard`);
    font();
    while (x.measureText(text).width > cw * 0.96 && size > 18) {
      size *= 0.94;
      font();
    }
    filled = Math.min(1, x.measureText(text).width / cw);
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    if (options.plate === true) {
      const half = Math.min(cw / 2, x.measureText(text).width / 2 + size * 0.34);
      x.fillStyle = 'rgba(4,7,14,.92)';
      x.beginPath();
      x.roundRect(cw / 2 - half, 6, half * 2, px - 12, 30);
      x.fill();
    }
    x.fillStyle = options.color ?? '#fff';
    x.fillText(text, cw / 2, px / 2 + 4);
  });
  const mesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    // 흰 글이 번져 흐려지지 않게 번짐이 시작되는 밝기 아래로 둔다
    new T.MeshBasicMaterial({ map, color: '#d6d6d6', transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide }),
  );
  mesh.userData['text'] = { text, half: [(w * filled) / 2, h * 0.39] } satisfies PlaneText;
  return mesh;
}

/** 글 판에 적힌 글과, 글이 차지하는 반너비와 반높이(판의 좌표). */
export interface PlaneText {
  readonly text: string;
  readonly half: readonly [number, number];
}

/** 이 판의 자리를 재게 한다(`boxes.ts`). 장치의 이름처럼 가려지면 안 되는 글에만 쓴다. */
export function measured(mesh: T.Mesh): T.Mesh {
  mesh.userData['measured'] = true;
  return mesh;
}

/** 장치의 이름. 어두운 판을 깔고 늘 앞에 그려, 핀 무늬나 빛나는 테두리나 다른 장치에 묻히지 않게 한다. */
export function labelPlane(text: string, w: number, h: number, options: { color?: string; weight?: number } = {}): T.Mesh {
  const mesh = textPlane(text, w, h, { ...options, plate: true });
  (mesh.material as T.MeshBasicMaterial).depthTest = false;
  mesh.renderOrder = 5;
  return measured(mesh);
}

/** 이름을 카메라 쪽으로 돌린다. 위에서 내려다볼 때도 납작해지지 않게 고개도 든다. */
export function faceCamera(o: T.Object3D, camera: T.PerspectiveCamera): void {
  const d = camera.position.clone().sub(o.position);
  o.rotation.order = 'YXZ';
  o.rotation.set(-Math.atan2(d.y, Math.hypot(d.x, d.z)) * 0.9, Math.atan2(d.x, Math.hypot(d.y, d.z)) * 0.85, 0);
}

export type Vec = readonly [number, number, number];
/** 카메라 한 자리: 위치, 보는 곳, 화각, 기울기. */
export interface Pose {
  readonly from: Vec;
  readonly to: Vec;
  readonly fov?: number;
  readonly roll?: number;
}
export const pose = (from: Vec, to: Vec, fov = 50, roll = 0): Pose => ({ from, to, fov, roll });
