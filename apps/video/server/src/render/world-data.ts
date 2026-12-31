import type { StageModel, StageOverlay, StageScene } from '../../stage/data.ts';
import type { Overlay, VisualScene, World, WorldModel } from '../api/visual.ts';
import { fitMotion } from './motion.ts';
import { type Palette, paletteOf } from './theme.ts';
import type { SceneTime } from './timeline.ts';

/** 3D 장면의 설계와 시간표를 브라우저의 그리개(`stage/`)가 읽는 값으로 바꾼다. 장치 번호는 0부터로 바꾼다. */
export function stageScene(
  scene: VisualScene,
  world: World,
  time: SceneTime,
  texts: boolean,
  palette: Palette = paletteOf(null),
  /** 움직임을 박자 안에 끝낸다(쇼츠, 썸네일). 본편은 설계한 빠르기 그대로다. */
  fit = false,
): StageScene {
  const { tones } = palette;
  const beats = scene.beats.map((_, i) => ({
    // 첫 샷은 장면과 함께 움직이기 시작한다(말은 조금 뒤에 나온다)
    start: i === 0 ? time.start : time.beats[i]!.start,
    end: time.beats[i]!.end,
  }));
  return {
    start: time.start,
    end: time.end,
    heading: texts ? scene.heading : null,
    kind: world.kind,
    sky: palette.sky,
    ground: palette.ground,
    grade: palette.grade,
    color: tones[world.tone],
    layout: world.layout,
    items: world.items.map((i) => ({
      label: i.label,
      sub: i.sub ?? '',
      shape: i.shape,
      color: tones[i.tone],
      value: i.value,
      display: i.display ?? '',
      blocks: i.blocks,
    })),
    links: world.links.map(([a, b]) => [a - 1, b - 1] as const),
    beats: scene.beats.map((b, i) => ({
      ...beats[i]!,
      shot: world.kind === 'custom' ? (b.shot ?? null) : fromZero(b.shot ?? null),
      overlay: texts && b.overlay != null ? stageOverlay(b.overlay, tones) : null,
    })),
    fits: fit && world.model != null ? fitMotion(scene, world.model, beats) : {},
    model: world.model == null ? null : stageModel(world.model, tones),
  };
}

function stageModel(model: WorldModel, tones: Palette['tones']): StageModel {
  return {
    floor: model.floor,
    dust: model.dust,
    shots: model.shots,
    parts: model.parts.map(({ tone, blendTone, ...p }) => ({ ...p, color: tones[tone], other: tones[blendTone] })),
    lines: model.lines.map(({ tone, ...l }) => ({ ...l, color: tones[tone] })),
  };
}

export function fromZero(shot: string | null): string | null {
  return shot === null ? null : shot.replace(/\d+$/, (n) => String(Number(n) - 1));
}

function stageOverlay(o: Overlay, tones: Palette['tones']): StageOverlay {
  switch (o.kind) {
    case 'number':
      return { ...o, unit: o.unit ?? '', color: tones[o.tone] };
    case 'label':
      return { ...o, sub: o.sub ?? '', color: tones[o.tone] };
    case 'punch':
      return { ...o, sub: o.sub ?? '', color: o.tone === null ? '#ffffff' : tones[o.tone] };
  }
}
