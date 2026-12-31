import { actOf, EVENT_DELAY } from '../../stage/data.ts';
import { compile, type Expr, ExprError, RESERVED, type Vars } from '../../stage/expr.ts';
import type { ModelCamera, VisualScene, WorldModel } from '../api/visual.ts';
import { HEIGHT, WIDTH } from './theme.ts';

/**
 * AI 가 지은 3D 장면의 뜻 검사: 식을 읽을 수 있고, 값이 터무니없지 않고, 박자마다 카메라에 무언가 보인다.
 * 겹침과 보기 좋은지는 정지 화면(`preview_scene`, 영상 검증)으로 본다.
 */

/** 부품을 모두 더한 수. 넘으면 한 프레임이 느려진다. */
const TOTAL_MAX = 4000;
const FAR = 300;
/** 박자 길이의 어림(초). 실제 길이는 음성이 정한다. */
const BEAT_SEC = (say: string, hold: number) => Math.max(1.5, say.length / 7) + hold;
/** 한 묶음에서 값을 보는 개수. */
const SAMPLES = 24;

type Triple = readonly [Expr, Expr, Expr];

export function modelProblems(scene: VisualScene, model: WorldModel, reused = false): string[] {
  const out: string[] = [];
  const names = model.shots.map((s) => s.name);
  const shots = new Set(names);
  if (shots.size < names.length) {
    out.push('model.shots 의 이름이 겹칩니다.');
  }
  for (const name of shots) {
    if (RESERVED.has(name)) {
      out.push(`샷 이름 ${name} 은 식에서 쓰는 말이라 쓸 수 없습니다.`);
    }
  }
  const ids = model.parts.map((p) => p.id);
  if (new Set(ids).size < ids.length) {
    out.push('model.parts 의 id 가 겹칩니다.');
  }
  const total = model.parts.reduce((n, p) => n + p.count, 0);
  if (total > TOTAL_MAX) {
    out.push(`부품이 모두 ${total}개입니다. ${TOTAL_MAX}개까지로 줄이세요.`);
  }
  for (const s of model.shots) {
    for (const [end, c] of [
      ['start', s.start],
      ['end', s.end],
    ] as const) {
      if (Math.hypot(...sub(c.to, c.from)) < 0.5) {
        out.push(`샷 ${s.name} 의 ${end}: from 과 to 가 너무 가깝습니다.`);
      }
    }
  }
  const used = new Set(scene.beats.flatMap((b) => (b.shot == null ? [] : [b.shot])));
  for (const shot of used) {
    if (!shots.has(shot)) {
      out.push(`샷 ${shot} 이 model.shots 에 없습니다. 있는 샷: ${names.join(', ')}.`);
    }
  }

  const compute = (where: string, e: Expr) => {
    try {
      const run = compile(e, shots);
      const idle = [...String(e).matchAll(/(?:go|since)\(\s*([a-z][a-z0-9_]*)/g)].map((m) => m[1]!).find((s) => !used.has(s));
      if (idle !== undefined && !reused) {
        out.push(`${where}: 「${String(e)}」이 가리키는 샷 ${idle} 을 쓰는 박자가 없어 일어나지 않습니다.`);
      }
      return run;
    } catch (error) {
      if (!(error instanceof ExprError)) {
        throw error;
      }
      out.push(`${where}: 「${String(e)}」 ${error.message}.`);
      return () => 0;
    }
  };
  const three = (where: string, e: Triple) => e.map((x) => compute(where, x));
  const parts = model.parts.map((p) => ({
    ...p,
    run: {
      at: three(`부품 ${p.id} 의 at`, p.at),
      size: three(`부품 ${p.id} 의 size`, p.size),
      other: [
        ...three(`부품 ${p.id} 의 turn`, p.turn),
        compute(`부품 ${p.id} 의 light`, p.light),
        compute(`부품 ${p.id} 의 blend`, p.blend),
      ],
      show: compute(`부품 ${p.id} 의 show`, p.show),
    },
  }));
  const lines = model.lines.map((l, k) => ({
    ...l,
    run: [
      ...three(`선 ${k + 1} 의 from`, l.from),
      ...three(`선 ${k + 1} 의 to`, l.to),
      compute(`선 ${k + 1} 의 light`, l.light),
      compute(`선 ${k + 1} 의 show`, l.show),
    ],
  }));
  if (out.length > 0) {
    return out;
  }

  const wild = new Set<string>();
  const fine = (values: readonly number[], where: string) => {
    if (values.some((v) => !Number.isFinite(v) || Math.abs(v) > FAR * 4)) {
      wild.add(`${where} 의 값이 셈할 수 없거나 너무 큽니다.`);
    }
  };
  const { beats, since } = roughClock(scene, model);
  let camera = model.shots[0]!.end;
  beats.forEach((beat, k) => {
    camera = model.shots.find((s) => s.name === scene.beats[k]!.shot)?.end ?? camera;
    const t = beat.start + (beat.end - beat.start) * 0.85;
    let seen = false;
    for (const p of parts) {
      for (const i of picks(p.count)) {
        const v: Vars = { t, i, n: p.count, since: since(t) };
        const at = p.run.at.map((f) => f(v)) as [number, number, number];
        const size = p.run.size.map((f) => f(v));
        const show = p.run.show(v);
        fine([...at, ...size, show, ...p.run.other.map((f) => f(v))], `부품 ${p.id}`);
        seen ||= show > 0.05 && inView(camera, at, Math.max(...size.map(Math.abs)) / 2);
      }
    }
    for (const [n, l] of lines.entries()) {
      for (const i of picks(l.count)) {
        fine(
          l.run.map((f) => f({ t, i, n: l.count, since: since(t) })),
          `선 ${n + 1}`,
        );
      }
    }
    if (!seen) {
      out.push(`박자 ${k + 1}: 카메라에 보이는 부품이 없습니다. 샷의 from, to 나 부품의 at, show 를 고치세요.`);
    }
  });
  return [...out, ...wild];
}

function picks(count: number): number[] {
  const step = Math.max(1, Math.ceil(count / SAMPLES));
  return Array.from({ length: Math.ceil(count / step) }, (_, k) => k * step);
}

/** 박자의 어림 시각과, 그 시각에 샷이 일어난 뒤 흐른 초. */
function roughClock(scene: VisualScene, model: WorldModel) {
  let at = 0;
  const first = new Map<string, number>();
  const beats = scene.beats.map((b) => {
    const start = at;
    at += BEAT_SEC(b.say, b.hold ?? 0);
    if (b.shot != null && !first.has(b.shot)) {
      first.set(b.shot, start + (EVENT_DELAY[actOf(model, b.shot)] ?? 0));
    }
    return { start, end: at };
  });
  return { beats, since: (t: number) => (shot: string) => (first.has(shot) ? t - first.get(shot)! : -1e6) };
}

type Vec = readonly [number, number, number];
const sub = (a: Vec, b: Vec): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** 반지름 `r` 인 것이 화면에 걸리는가(기울기는 보지 않는 어림). */
function inView(c: ModelCamera, at: Vec, r: number): boolean {
  const ahead = unit(sub(c.to, c.from));
  const side = unit(cross(ahead, Math.abs(ahead[1]) > 0.999 ? [0, 0, 1] : [0, 1, 0]));
  const up = cross(side, ahead);
  const d = sub(at, c.from);
  const depth = dot(d, ahead);
  if (depth <= 0.05 || depth > FAR) {
    return false;
  }
  const tall = Math.tan((c.fov * Math.PI) / 360) * depth;
  return Math.abs(dot(d, up)) <= tall + r && Math.abs(dot(d, side)) <= (tall * WIDTH) / HEIGHT + r;
}
