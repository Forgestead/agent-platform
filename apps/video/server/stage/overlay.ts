import type { StageOverlay, StageScene, TextBox } from './data.ts';
import { clamp, ex, H, io, lerp, TALL, W } from './kit.ts';

/** 3D 위에 얹는 글: 큰 숫자, 왼쪽 아래 이름표, 한 방 문구, 왼쪽 위 장면 이름. */

type Ctx = CanvasRenderingContext2D;

/** 글의 자리. 세로 화면은 아래 1/5 과 오른쪽에 쇼츠의 단추와 제목이 덮이므로 그 위에 좁게 놓는다. */
const AT = TALL
  ? { shade: 900, number: 1330, caption: 1410, wide: 840, label: 1440, left: 80, title: 760, punch: 1330, sub: 1300 }
  : { shade: 640, number: 900, caption: 972, wide: 1500, label: 1000, left: 110, title: 1300, punch: 920, sub: 890 };
let boxes: TextBox[] = [];

/** 글을 쓰고 자리를 적어 둔다. */
function write(x: Ctx, text: string, ax: number, ay: number): void {
  x.fillText(text, ax, ay);
  const m = x.measureText(text);
  const at = x.getTransform();
  // 옮기고 키우기만 한다(돌리지 않는다)
  const px = (v: number) => at.a * v + at.e;
  const py = (v: number) => at.d * v + at.f;
  boxes.push({
    text,
    over: true,
    group: null,
    x0: px(ax - m.actualBoundingBoxLeft),
    x1: px(ax + m.actualBoundingBoxRight),
    y0: py(ay - m.actualBoundingBoxAscent),
    y1: py(ay + m.actualBoundingBoxDescent),
  });
}

const font = (weight: number, size: number) => `${weight} ${size}px Pretendard`;

/** 너비에 맞을 때까지 줄인 글자 크기. */
function fit(x: Ctx, text: string, weight: number, size: number, width: number): number {
  x.font = font(weight, size);
  const w = x.measureText(text).width;
  return w <= width ? size : (size * width) / w;
}

/** 얹는 글을 그리고 그 자리를 돌려준다. */
export function drawOverlays(x: Ctx, scene: StageScene, t: number): readonly TextBox[] {
  boxes = [];
  if (scene.heading !== null) {
    heading(x, scene.heading, scene.color, io((t - scene.start - 0.3) / 0.4) * (1 - io((t - scene.end + 0.3) / 0.3)));
  }
  for (const b of scene.beats) {
    if (b.overlay !== null) {
      // 같은 글이 다음 박자로 이어지지 않으므로 박자 끝에서 걷는다
      draw(x, b.overlay, t, b.start + 0.1, b.end - 0.12);
    }
  }
  return boxes;
}

function draw(x: Ctx, o: StageOverlay, t: number, start: number, end: number): void {
  if (t < start || t > end + 0.2) {
    return;
  }
  x.save();
  x.textBaseline = 'alphabetic';
  x.shadowColor = 'rgba(0,0,0,.8)';
  x.shadowBlur = 36;
  const leave = 1 - io((t - end) / 0.2);
  shade(x, ex((t - start) / 0.4) * leave);
  if (o.kind === 'number') {
    number(x, o, t - start, leave);
  } else if (o.kind === 'label') {
    label(x, o, t - start, leave);
  } else {
    punch(x, o, t - start, leave);
  }
  x.restore();
}

/** 글 뒤를 어둡게 깔아, 밝은 조각이 지나가도 작은 글이 읽히게 한다. */
function shade(x: Ctx, alpha: number): void {
  const g = x.createLinearGradient(0, AT.shade, 0, H);
  g.addColorStop(0, 'rgba(2,4,10,0)');
  g.addColorStop(0.45, `rgba(2,4,10,${0.6 * alpha})`);
  g.addColorStop(1, `rgba(2,4,10,${0.78 * alpha})`);
  x.save();
  x.shadowColor = 'transparent';
  x.fillStyle = g;
  x.fillRect(0, AT.shade, W, H - AT.shade);
  x.restore();
}

function heading(x: Ctx, text: string, color: string, alpha: number): void {
  if (alpha <= 0) {
    return;
  }
  x.save();
  x.globalAlpha = alpha * 0.92;
  x.shadowColor = 'rgba(0,0,0,.8)';
  x.shadowBlur = 20;
  x.fillStyle = color;
  x.fillRect(80, 74, 7, 38);
  x.fillStyle = '#fff';
  x.textBaseline = 'middle';
  x.font = font(700, fit(x, text, 700, 36, 900));
  write(x, text, 106, 94);
  x.restore();
}

function number(x: Ctx, o: Extract<StageOverlay, { kind: 'number' }>, d: number, leave: number): void {
  const k = ex(d / 0.4);
  const run = ex(d / 1.3);
  const digits = Math.max(decimals(o.from), decimals(o.to));
  const value = lerp(o.from, o.to, run).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  x.globalAlpha = k * leave;
  // 숫자가 바뀌어도 자리가 흔들리지 않게 칸 너비를 고정한다
  const widest = Math.max(...[o.from, o.to].map((v) => v.toLocaleString('en-US', { minimumFractionDigits: digits }).length));
  const size = Math.min(TALL ? 200 : 170, AT.wide / (widest * 0.6 + o.unit.length * 0.75));
  const step = (ch: string) => (/[,.]/.test(ch) ? size * 0.3 : size * 0.62);
  x.font = font(800, size);
  const unitWidth = o.unit === '' ? 0 : x.measureText(o.unit).width * 0.62 + size * 0.14;
  let at = W / 2 - ([...value].reduce((n, ch) => n + step(ch), 0) + unitWidth) / 2;
  x.fillStyle = o.color;
  x.textAlign = 'center';
  boxes.push({ text: value + o.unit, over: true, group: null, x0: at, x1: W - at, y0: AT.number - size * 0.74, y1: AT.number });
  for (const ch of value) {
    x.fillText(ch, at + step(ch) / 2, AT.number);
    at += step(ch);
  }
  if (o.unit !== '') {
    x.textAlign = 'left';
    x.font = font(700, size * 0.62);
    x.fillText(o.unit, at + size * 0.14, AT.number);
  }
  x.textAlign = 'center';
  x.fillStyle = 'rgba(255,255,255,.92)';
  x.font = font(600, fit(x, o.caption, 600, 46, AT.wide));
  write(x, o.caption, W / 2, AT.caption);
}

function decimals(v: number): number {
  return Math.min(3, (String(v).split('.')[1] ?? '').length);
}

function label(x: Ctx, o: Extract<StageOverlay, { kind: 'label' }>, d: number, leave: number): void {
  const k = ex(d / 0.5);
  const tall = o.sub === '' ? 96 : 150;
  x.globalAlpha = leave;
  x.fillStyle = o.color;
  x.fillRect(AT.left, AT.label - tall * k, 9, tall * k);
  x.beginPath();
  x.rect(AT.left + 9, AT.label - 220, 1600, 260);
  x.clip();
  x.fillStyle = '#fff';
  x.font = font(800, fit(x, o.title, 800, 84, AT.title));
  write(x, o.title, AT.left + 40 - 700 * (1 - k), AT.label - (o.sub === '' ? 16 : 76));
  x.fillStyle = o.color;
  x.font = font(600, fit(x, o.sub, 600, 42, AT.title));
  write(x, o.sub, AT.left + 40 - 900 * (1 - k), AT.label - 14);
}

/** 세로 화면은 좁아, 띄어 쓴 곳에서 길이가 가장 비슷한 두 줄로 나눈다. */
function halves(text: string): string[] {
  const words = text.split(' ');
  if (words.length < 2) {
    return [text];
  }
  const cuts = words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
  return cuts.reduce((a, b) => (Math.max(...b.map((l) => l.length)) < Math.max(...a.map((l) => l.length)) ? b : a));
}

function punch(x: Ctx, o: Extract<StageOverlay, { kind: 'punch' }>, d: number, leave: number): void {
  const k = ex(d / 0.4);
  x.globalAlpha = clamp(k * 1.6) * leave;
  x.textAlign = 'center';
  x.translate(W / 2, o.sub === '' ? AT.punch : AT.sub);
  const zoom = lerp(1.35, 1, k) + Math.min(0.06, 0.017 * d);
  x.scale(zoom, zoom);
  x.fillStyle = o.color;
  const lines = TALL && fit(x, o.text, 800, 170, AT.wide) < 170 ? halves(o.text) : [o.text];
  const size = Math.min(...lines.map((l) => fit(x, l, 800, 170, TALL ? AT.wide : 1560)));
  x.font = font(800, size);
  // 마지막 줄이 정한 자리에 온다
  lines.forEach((l, i) => write(x, l, 0, (i + 1 - lines.length) * size * 1.12));
  if (o.sub !== '') {
    x.fillStyle = 'rgba(255,255,255,.92)';
    x.font = font(600, fit(x, o.sub, 600, 46, TALL ? AT.wide : 1400));
    write(x, o.sub, 0, 74);
  }
}

/** 장면의 가장자리를 어둡게. */
export function vignette(x: Ctx): void {
  const g = x.createRadialGradient(W / 2, H / 2, 520, W / 2, H / 2, 1180);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,.62)');
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);
}
