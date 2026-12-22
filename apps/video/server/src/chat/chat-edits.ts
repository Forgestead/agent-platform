import type { PlanData, PlanSection, Scene, ScenesData, ScriptData } from '../api/stage-data.ts';
import type { EpisodeVisual, VisualScene } from '../api/visual.ts';
import type { ScriptSectionInput } from '../stage/reading-time.ts';
import { ToolInputError } from '../tools/tool-checks.ts';

/**
 * 채팅의 부분 수정을 지금 기록에 얹는 순수 함수들. 말하지 않은 칸과 항목은 글자까지 그대로 둔다.
 * 없는 항목을 가리키거나 바뀐 것이 없으면 이유를 던진다(도구가 Claude 에게 돌려준다).
 * 돌려주는 `items` 는 화면의 채팅에 보이는 「고친 항목」이다.
 */
export interface Edited<T> {
  readonly data: T;
  readonly items: readonly string[];
}

/** 준 칸만(undefined 가 아닌 칸만) 얹는다. */
function patched<T extends object>(base: T, patch: Partial<T>): T {
  return { ...base, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function requireChange(items: readonly string[]): void {
  if (items.length === 0) {
    throw new ToolInputError('바뀐 것이 없습니다. 지금 내용과 다르게 고칠 칸을 주세요.');
  }
}

function noDuplicates(ids: readonly (string | number)[], what: string): void {
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup !== undefined) {
    throw new ToolInputError(`${what} ${dup} 을(를) 두 번 적었습니다. 한 번만 적으세요.`);
  }
}

export type PlanPatch = Partial<Omit<PlanData, 'sections' | 'madeWith'>> & {
  readonly sections?: readonly (Pick<PlanSection, 'id'> & Partial<PlanSection>)[];
};

const PLAN_FIELDS = {
  title: '제목',
  audience: '대상 시청자',
  goal: '목표',
  durationSec: '길이',
  tone: '말투',
  keyMessages: '핵심 메시지',
} as const;

export function editPlan(current: PlanData, patch: PlanPatch): Edited<PlanData> {
  const { sections: edits = [], ...fields } = patch;
  const sections = editSections(current.sections, edits);
  const data: PlanData = { ...patched<PlanData>(current, fields), sections };
  const items = [
    ...(Object.keys(PLAN_FIELDS) as (keyof typeof PLAN_FIELDS)[]).filter((k) => !same(data[k], current[k])).map((k) => PLAN_FIELDS[k]),
    ...changedSections(current.sections, sections),
  ];
  requireChange(items);
  return { data, items };
}

export type ScriptPatch = readonly (Pick<ScriptSectionInput, 'id'> & Partial<ScriptSectionInput>)[];

/** 읽는 시간은 부르는 쪽이 다시 잰다(`timeScript`). */
export function editScript(current: ScriptData, edits: ScriptPatch): Edited<ScriptSectionInput[]> {
  const before = current.sections.map(({ id, name, seconds, narration, onScreenText }) => ({ id, name, seconds, narration, onScreenText }));
  const data = editSections(before, edits);
  const items = changedSections(before, data);
  requireChange(items);
  return { data, items };
}

function editSections<T extends { readonly id: string }>(current: readonly T[], edits: readonly (Pick<T, 'id'> & Partial<T>)[]): T[] {
  noDuplicates(
    edits.map((e) => e.id),
    '구성 id',
  );
  const known = current.map((s) => s.id);
  const unknown = edits.filter((e) => !known.includes(e.id)).map((e) => e.id);
  if (unknown.length > 0) {
    throw new ToolInputError(`없는 구성 id: ${unknown.join(', ')}. 있는 id: ${known.join(', ')}.`);
  }
  return current.map((s) => {
    const edit = edits.find((e) => e.id === s.id);
    return edit === undefined ? s : patched(s, edit as Partial<T>);
  });
}

function changedSections<T extends { readonly id: string; readonly name: string }>(before: readonly T[], after: readonly T[]): string[] {
  return after.filter((s, i) => !same(s, before[i])).map((s) => `구성 「${s.name}」`);
}

export interface ScenesPatch {
  readonly edit?: readonly (Pick<Scene, 'no'> & Partial<Scene>)[];
  readonly remove?: readonly number[];
  /** `after` 번 장면 뒤에 넣는다(0 이면 맨 앞). */
  readonly insert?: readonly { readonly after: number; readonly scene: Omit<Scene, 'no'> }[];
}

/** 번호는 모두 고치기 전의 번호다. 빼거나 넣었으면 1부터 다시 매긴다. */
export function editScenes(current: ScenesData, patch: ScenesPatch): Edited<ScenesData> {
  const { edit = [], remove = [], insert = [] } = patch;
  const known = current.scenes.map((s) => s.no);
  noDuplicates([...edit.map((e) => e.no), ...remove], '장면 번호');
  const unknown = [...edit.map((e) => e.no), ...remove, ...insert.map((i) => i.after).filter((n) => n !== 0)].filter(
    (n) => !known.includes(n),
  );
  if (unknown.length > 0) {
    throw new ToolInputError(`없는 장면 번호: ${unknown.join(', ')}. 있는 번호: ${known.join(', ')}.`);
  }
  const items: string[] = [];
  const next: Omit<Scene, 'no'>[] = [];
  const put = (after: number) => {
    for (const i of insert.filter((x) => x.after === after)) {
      items.push(after === 0 ? '맨 앞에 장면 추가' : `장면 ${after} 뒤에 추가`);
      next.push(i.scene);
    }
  };
  put(0);
  for (const scene of current.scenes) {
    if (remove.includes(scene.no)) {
      items.push(`장면 ${scene.no} 삭제`);
    } else {
      const e = edit.find((x) => x.no === scene.no);
      const changed = e === undefined ? scene : patched(scene, e);
      if (!same(changed, scene)) {
        items.push(`장면 ${scene.no}`);
      }
      next.push(changed);
    }
    put(scene.no);
  }
  requireChange(items);
  if (next.length === 0) {
    throw new ToolInputError('장면을 모두 지울 수는 없습니다.');
  }
  const renumber = remove.length + insert.length > 0;
  const scenes = next.map((s, i) => ({ ...s, no: renumber ? i + 1 : (s as Scene).no }));
  return { data: { scenes, totalSec: Math.round(scenes.reduce((sum, s) => sum + s.seconds, 0) * 10) / 10 }, items };
}

export interface EpisodePatch {
  readonly title?: string;
  /** 같은 id 의 장면을 통째로 바꾼다. */
  readonly replace?: readonly VisualScene[];
  readonly remove?: readonly string[];
  /** `after` 장면 뒤에 넣는다(null 이면 맨 앞). */
  readonly insert?: readonly { readonly after: string | null; readonly scene: VisualScene }[];
}

export function editEpisode(current: EpisodeVisual, patch: EpisodePatch): Edited<EpisodeVisual> {
  const { title = current.title, replace = [], remove = [], insert = [] } = patch;
  const known = current.scenes.map((s) => s.id);
  noDuplicates([...replace.map((s) => s.id), ...remove], '장면 id');
  const unknown = [...replace.map((s) => s.id), ...remove, ...insert.map((i) => i.after).filter((id) => id !== null)].filter(
    (id) => !known.includes(id),
  );
  if (unknown.length > 0) {
    throw new ToolInputError(`없는 장면 id: ${unknown.join(', ')}. 있는 id: ${known.join(', ')}.`);
  }
  const items: string[] = title === current.title ? [] : ['제목'];
  const scenes: VisualScene[] = [];
  const nameOf = (scene: VisualScene) => `「${scene.heading ?? scene.id}」`;
  const put = (after: string | null) => {
    for (const i of insert.filter((x) => x.after === after)) {
      items.push(`장면 ${nameOf(i.scene)} 추가`);
      scenes.push(i.scene);
    }
  };
  put(null);
  current.scenes.forEach((scene, i) => {
    if (remove.includes(scene.id)) {
      items.push(`장면 ${i + 1} ${nameOf(scene)} 삭제`);
    } else {
      const next = replace.find((s) => s.id === scene.id) ?? scene;
      if (!same(next, scene)) {
        items.push(`장면 ${i + 1} ${nameOf(next)}`);
      }
      scenes.push(next);
    }
    put(scene.id);
  });
  requireChange(items);
  if (scenes.length === 0) {
    throw new ToolInputError('장면을 모두 지울 수는 없습니다.');
  }
  return { data: { title, scenes }, items };
}
