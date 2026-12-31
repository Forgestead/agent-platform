import type { StageModel, StageOverlay, StageScene } from '../../stage/data.ts';
import type { Overlay, VisualScene, World, WorldModel } from '../api/visual.ts';
import { TONE_COLORS } from './theme.ts';
import type { SceneTime } from './timeline.ts';

/** 3D 장면의 설계와 시간표를 브라우저의 그리개(`stage/`)가 읽는 값으로 바꾼다. 장치 번호는 0부터로 바꾼다. */
export function stageScene(scene: VisualScene, world: World, time: SceneTime, texts: boolean): StageScene {
  return {
    start: time.start,
    end: time.end,
    heading: texts ? scene.heading : null,
    kind: world.kind,
    color: TONE_COLORS[world.tone],
    layout: world.layout,
    items: world.items.map((i) => ({
      label: i.label,
      sub: i.sub ?? '',
      shape: i.shape,
      color: TONE_COLORS[i.tone],
      value: i.value,
      display: i.display ?? '',
      blocks: i.blocks,
    })),
    links: world.links.map(([a, b]) => [a - 1, b - 1] as const),
    beats: scene.beats.map((b, i) => ({
      // 첫 샷은 장면과 함께 움직이기 시작한다(말은 조금 뒤에 나온다)
      start: i === 0 ? time.start : time.beats[i]!.start,
      end: time.beats[i]!.end,
      shot: world.kind === 'custom' ? (b.shot ?? null) : fromZero(b.shot ?? null),
      overlay: texts && b.overlay != null ? stageOverlay(b.overlay) : null,
    })),
    model: world.model == null ? null : stageModel(world.model),
  };
}

function stageModel(model: WorldModel): StageModel {
  return {
    floor: model.floor,
    dust: model.dust,
    shots: model.shots,
    parts: model.parts.map(({ tone, blendTone, ...p }) => ({ ...p, color: TONE_COLORS[tone], other: TONE_COLORS[blendTone] })),
    lines: model.lines.map(({ tone, ...l }) => ({ ...l, color: TONE_COLORS[tone] })),
  };
}

export function fromZero(shot: string | null): string | null {
  return shot === null ? null : shot.replace(/\d+$/, (n) => String(Number(n) - 1));
}

function stageOverlay(o: Overlay): StageOverlay {
  switch (o.kind) {
    case 'number':
      return { ...o, unit: o.unit ?? '', color: TONE_COLORS[o.tone] };
    case 'label':
      return { ...o, sub: o.sub ?? '', color: TONE_COLORS[o.tone] };
    case 'punch':
      return { ...o, sub: o.sub ?? '', color: o.tone === null ? '#ffffff' : TONE_COLORS[o.tone] };
  }
}
