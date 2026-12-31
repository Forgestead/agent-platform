import { type EpisodeVisual, HEADING_ROWS, STAGE_COLS, STAGE_ROWS, type VisualElement, type VisualScene } from '../api/visual.ts';
import { overlapArea, parseRef, partIndex, type Rect, rectOf } from './geometry.ts';
import { FONT_CELLS, ITEM_FONT_CELLS, textHeightCells } from './theme.ts';
import { worldProblems } from './world-check.ts';

/**
 * 화면 설계의 뜻 검사. 맞춤 도구가 저장하기 전에 부르고, 걸리면 이유 목록을 Claude 에게 돌려준다(던지지 않는다).
 *
 * - id: 장면 id, 장면 안 요소 id 가 겹치지 않는다.
 * - 참조: 박자의 show, focus, hide 와 화살표의 끝이 있는 요소나 맞는 부분을 가리킨다. 화살표 끝은 화살표가 아니다.
 * - 모양: 격자 줄마다 칸 수가 같고, 색과 이름의 개수가 맞는다. 표 줄은 머리와 칸 수가 같다. 그래프 값은 이름 수와 같다.
 * - 자리: 요소가 화면 안(제목이 있으면 띠 아래, 바닥 여백 위)에 있고, 같은 때 보이는 요소끼리 겹치지 않는다.
 * - 글: 글, 목록, 상자 이름이 자리에 크게 넘치지 않는다(어림, 장면 쪽이 조금 넘치는 것은 글자를 줄여 맞춘다).
 */

/** 바닥 여백(칸). 자막과 진행 표시가 놓인다. */
export const BOTTOM_MARGIN = 0.25;
/** 겹침으로 치는 넓이(칸²). 테두리가 닿는 정도는 넘긴다. */
const OVERLAP_EPS = 0.05;
/** 글 넘침 어림이 이만큼 넘으면 거절한다. */
const FIT_SLACK = 1.25;

/** `reused`: 본편의 3D 장면을 옮긴 쇼츠. 샷을 일부만 쓰므로 일어나지 않는 움직임이 있어도 된다. */
export function checkVisual(visual: EpisodeVisual, reused = false): string[] {
  const problems: string[] = [];
  const sceneIds = new Set<string>();
  for (const scene of visual.scenes) {
    if (sceneIds.has(scene.id)) {
      problems.push(`장면 id ${scene.id} 가 겹칩니다.`);
    }
    sceneIds.add(scene.id);
    problems.push(...checkScene(scene, reused).map((p) => `장면 ${scene.id}: ${p}`));
  }
  return problems;
}

function checkScene(scene: VisualScene, reused: boolean): string[] {
  const problems: string[] = [];
  const byId = new Map<string, VisualElement>();
  for (const el of scene.elements) {
    if (byId.has(el.id)) {
      problems.push(`요소 id ${el.id} 가 겹칩니다.`);
    }
    byId.set(el.id, el);
  }

  const refProblem = (ref: string): string | null => {
    const { id, part } = parseRef(ref);
    const el = byId.get(id);
    if (el === undefined) {
      return `없는 요소 ${id}`;
    }
    if (part !== null && partIndex(el, part) === null) {
      return `${el.kind} 요소 ${id} 에 부분 ${part} 가 없습니다`;
    }
    return null;
  };

  scene.beats.forEach((beat, i) => {
    for (const [field, refs] of [
      ['show', beat.show],
      ['focus', beat.focus],
      ['hide', beat.hide],
    ] as const) {
      for (const ref of refs) {
        const p = refProblem(ref);
        if (p !== null) {
          problems.push(`박자 ${i + 1} 의 ${field}: ${p}`);
        }
      }
    }
  });

  for (const el of scene.elements) {
    problems.push(...shapeProblems(el).map((p) => `요소 ${el.id}: ${p}`));
    if (el.kind === 'arrow') {
      for (const end of [el.from, el.to]) {
        const p = refProblem(end);
        if (p !== null) {
          problems.push(`화살표 ${el.id} 의 끝: ${p}`);
        } else if (byId.get(parseRef(end).id)?.kind === 'arrow') {
          problems.push(`화살표 ${el.id} 의 끝 ${end} 이 화살표입니다.`);
        }
      }
      if (el.from === el.to) {
        problems.push(`화살표 ${el.id} 의 시작과 끝이 같습니다.`);
      }
      continue;
    }
    const r = rectOf(el)!;
    const top = scene.heading === null ? 0 : HEADING_ROWS;
    if (r.x + r.w > STAGE_COLS + 1e-9 || r.y < top - 1e-9 || r.y + r.h > STAGE_ROWS - BOTTOM_MARGIN + 1e-9) {
      problems.push(`요소 ${el.id} 가 화면 밖입니다(놓을 수 있는 곳: x 0~${STAGE_COLS}, y ${top}~${STAGE_ROWS - BOTTOM_MARGIN}).`);
    }
    const fit = fitProblem(el, r);
    if (fit !== null) {
      problems.push(`요소 ${el.id}: ${fit}`);
    }
  }

  problems.push(...overlapProblems(scene), ...worldProblems(scene, reused));
  return problems;
}

function shapeProblems(el: VisualElement): string[] {
  const out: string[] = [];
  if (el.kind === 'grid') {
    const cols = el.rows[0]?.length ?? 0;
    if (el.rows.some((r) => r.length !== cols)) {
      out.push('격자 줄마다 칸 수가 같아야 합니다.');
    }
    if (el.tones !== null && (el.tones.length !== el.rows.length || el.tones.some((r) => r.length !== cols))) {
      out.push('tones 는 rows 와 같은 모양이어야 합니다.');
    }
    if (el.colLabels !== null && el.colLabels.length !== cols) {
      out.push(`colLabels 는 칸 수(${cols})만큼이어야 합니다.`);
    }
    if (el.rowLabels !== null && el.rowLabels.length !== el.rows.length) {
      out.push(`rowLabels 는 줄 수(${el.rows.length})만큼이어야 합니다.`);
    }
  }
  if (el.kind === 'table' && el.rows.some((r) => r.length !== el.header.length)) {
    out.push(`표 줄마다 머리와 같은 칸 수(${el.header.length})여야 합니다.`);
  }
  if (el.kind === 'chart' && el.series.some((s) => s.values.length !== el.labels.length)) {
    out.push(`계열마다 값이 labels 수(${el.labels.length})만큼이어야 합니다.`);
  }
  return out;
}

function fitProblem(el: VisualElement, r: Rect): string | null {
  const over = (need: number, have: number, what: string) =>
    need > have * FIT_SLACK
      ? `${what}이 자리에 넘칩니다(어림 높이 ${need.toFixed(1)}칸, 자리 ${have.toFixed(1)}칸). 글을 줄이거나 자리를 키우세요.`
      : null;
  switch (el.kind) {
    case 'text':
      return over(textHeightCells(el.text, r.w, FONT_CELLS[el.style]), r.h, '글');
    case 'bullets': {
      const need = el.items.reduce((n, item) => n + textHeightCells(`• ${item}`, r.w, ITEM_FONT_CELLS) + 0.12, 0);
      return over(need, r.h, '목록');
    }
    case 'box': {
      const need = textHeightCells(el.label, r.w * 0.9, ITEM_FONT_CELLS) + (el.sub === null ? 0 : textHeightCells(el.sub, r.w * 0.9, 0.26));
      return over(need, r.h, '상자 글');
    }
    default:
      return null;
  }
}

/** 요소가 보이는 박자 구간 [처음, 끝)(박자 번호, 0부터). 나타나기 전이나 사라진 뒤의 자리는 겹쳐도 된다. */
export function visibleBeats(scene: VisualScene, id: string): { from: number; to: number } {
  const touches = (refs: readonly string[]) => refs.some((r) => parseRef(r).id === id);
  const whole = (refs: readonly string[]) => refs.includes(id);
  let from = 0;
  const shownAt = scene.beats.findIndex((b) => touches(b.show));
  if (shownAt >= 0) {
    // 요소 전체가 처음 나타나는 박자. 부분만 나오면 처음 부분이 나오는 박자에 틀이 나타난다
    const wholeAt = scene.beats.findIndex((b) => whole(b.show));
    from = wholeAt >= 0 ? Math.min(wholeAt, shownAt) : shownAt;
  }
  const hiddenAt = scene.beats.findIndex((b, i) => i >= from && whole(b.hide));
  return { from, to: hiddenAt >= 0 ? hiddenAt : scene.beats.length };
}

function overlapProblems(scene: VisualScene): string[] {
  const placed = scene.elements.flatMap((el) => {
    const r = rectOf(el);
    return r === null ? [] : [{ el, r, beats: visibleBeats(scene, el.id) }];
  });
  const out: string[] = [];
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i]!;
      const b = placed[j]!;
      const together = a.beats.from < b.beats.to && b.beats.from < a.beats.to;
      if (together && overlapArea(a.r, b.r) > OVERLAP_EPS) {
        out.push(`요소 ${a.el.id} 와 ${b.el.id} 가 같은 때 보이면서 자리가 겹칩니다.`);
      }
    }
  }
  return out;
}
