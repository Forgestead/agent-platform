import { actOf, EVENT_DELAY, type StageFit } from '../../stage/data.ts';
import { compile, type Expr } from '../../stage/expr.ts';
import type { VisualScene, WorldModel } from '../api/visual.ts';

/**
 * AI 가 지은 3D 장면의 움직임을 짧은 박자에 맞춘다. 식의 시각은 본편의 박자에 맞춘 초라서, 쇼츠처럼 같은 샷을 짧게 쓰면
 * 일이 벌어지기 전에 다음 샷으로 넘어간다. 그런 샷은 움직임을 빠르게 돌려 안에 끝나게 한다.
 */

/** 샷의 이 비율 안에 움직임이 끝나야 다 된 모습이 보인다. */
export const DONE_AT = 0.8;
/** 이보다 빨리 돌려야 하면 알아볼 수 없다. */
export const RUSH_MAX = 3;

/** 샷마다, 일이 일어난 뒤 `go` 로 적은 움직임이 모두 끝나는 초. 움직임이 없는 샷은 없다. */
export function motionSeconds(model: WorldModel): Map<string, number> {
  const out = new Map<string, number>();
  const shots = new Set(model.shots.map((s) => s.name));
  const onGo = (shot: string, end: number) => {
    if (Number.isFinite(end) && end > (out.get(shot) ?? 0)) {
      out.set(shot, end);
    }
  };
  const read = (count: number, exprs: readonly Expr[]) => {
    const moving = exprs.filter((e) => String(e).includes('go(')).map((e) => compile(e, shots));
    for (let i = 0; i < count; i++) {
      for (const run of moving) {
        run({ t: 0, i, n: count, since: () => 0, onGo });
      }
    }
  };
  for (const p of model.parts) {
    read(p.count, [...p.at, ...p.size, ...p.turn, p.light, p.blend, p.show]);
  }
  for (const l of model.lines) {
    read(l.count, [...l.from, ...l.to, l.light, l.show]);
  }
  return out;
}

/** 박자들의 시각으로, 움직임이 다 끝나지 못하는 샷과 돌릴 빠르기를 정한다. */
export function fitMotion(
  scene: VisualScene,
  model: WorldModel,
  beats: readonly { readonly start: number; readonly end: number }[],
): Record<string, StageFit> {
  const motion = motionSeconds(model);
  const out: Record<string, StageFit> = {};
  const seen = new Set<string>();
  scene.beats.forEach((b, i) => {
    const shot = b.shot ?? null;
    if (shot === null || seen.has(shot)) {
      return;
    }
    seen.add(shot);
    const next = scene.beats.findIndex((x, k) => k > i && x.shot != null && x.shot !== shot);
    const end = beats[next < 0 ? beats.length - 1 : next - 1]!.end;
    const room = Math.max(0.2, (end - beats[i]!.start) * DONE_AT - (EVENT_DELAY[actOf(model, shot)] ?? 0));
    const speed = (motion.get(shot) ?? 0) / room;
    if (speed > 1) {
      out[shot] = { speed, room };
    }
  });
  return out;
}
