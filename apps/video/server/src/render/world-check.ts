import { type VisualScene, WORLD_SHOTS } from '../api/visual.ts';
import { modelProblems } from './model-check.ts';

/** 3D 장면의 뜻 검사: 샷이 그 장면의 것이고, 가리키는 장치가 있고, 평면 요소와 섞이지 않는다. */

/** 이보다 많으면 칸이 좁아 이름과 블록이 겹쳐 보인다. */
const ROW_MAX = 6;

export function worldProblems(scene: VisualScene, reused = false): string[] {
  const world = scene.world ?? null;
  if (world === null) {
    return scene.beats.flatMap((b, i) =>
      (b.shot ?? null) !== null || (b.overlay ?? null) !== null ? [`박자 ${i + 1}: shot 과 overlay 는 3D 장면(world)에서만 씁니다.`] : [],
    );
  }
  const out: string[] = [];
  if (scene.elements.length > 0) {
    out.push('3D 장면에는 elements 를 놓지 않습니다. 글은 박자의 overlay 로 얹으세요.');
  }
  const count = world.items.length;
  const needsItems = world.kind === 'nodes' || world.kind === 'bars';
  if (needsItems && count < 2) {
    out.push(`${world.kind} 에는 items 가 둘 이상 있어야 합니다.`);
  }
  if (!needsItems && count > 0) {
    out.push(`${world.kind} 에는 items 를 쓰지 않습니다.`);
  }
  if ((world.kind === 'bars' || world.layout === 'row') && count > ROW_MAX) {
    out.push(`한 줄에는 ${ROW_MAX}개까지 놓습니다. 줄이거나 layout 을 grid 로 바꾸세요.`);
  }
  if (world.kind === 'bars' && world.items.every((i) => i.value === 0)) {
    out.push('bars 의 items 에 value 를 적으세요.');
  }
  for (const [a, b] of world.links) {
    if (a < 1 || b < 1 || a > count || b > count || a === b) {
      out.push(`links 의 [${a}, ${b}] 가 맞지 않습니다(1~${count}, 서로 달라야 합니다).`);
    }
  }
  const model = world.model ?? null;
  if ((world.kind === 'custom') !== (model !== null)) {
    out.push(
      model === null
        ? 'custom 에는 model 을 적으세요.'
        : `${world.kind} 에는 model 을 쓰지 않습니다. 새로 지으려면 kind 를 custom 으로 하세요.`,
    );
    return out;
  }
  if (model !== null) {
    if (scene.beats[0]!.shot == null) {
      out.push(`박자 1: 3D 장면의 첫 박자에는 shot 을 적으세요(${model.shots.map((s) => s.name).join(', ')}).`);
    }
    return [...out, ...modelProblems(scene, model, reused)];
  }
  const shots = WORLD_SHOTS[world.kind];
  scene.beats.forEach((b, i) => {
    const shot = b.shot ?? null;
    if (shot === null) {
      if (i === 0) {
        out.push(`박자 1: 3D 장면의 첫 박자에는 shot 을 적으세요(${shots.join(', ')}).`);
      }
      return;
    }
    const [name, target] = shot.split(':') as [string, string | undefined];
    if (!shots.includes(target === undefined ? name : `${name}:N`)) {
      out.push(`박자 ${i + 1}: ${world.kind} 에 샷 ${shot} 이 없습니다. 쓸 수 있는 샷: ${shots.join(', ')}.`);
    } else if (target !== undefined && (Number(target) < 1 || Number(target) > count)) {
      out.push(`박자 ${i + 1}: 샷 ${shot} 이 가리키는 장치가 없습니다(1~${count}).`);
    } else if (name === 'rebuild' && !scene.beats.slice(0, i).some((p) => p.shot === `fail:${target}`)) {
      out.push(`박자 ${i + 1}: rebuild:${target} 앞에 fail:${target} 박자가 있어야 합니다.`);
    }
  });
  return out;
}
