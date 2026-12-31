import type { ScriptData } from '../api/stage-data.ts';
import type { EpisodeVisual } from '../api/visual.ts';

/** 검증할 글 한 덩이: 대본의 구성이나 편의 장면. */
export interface CheckItem {
  readonly id: string;
  readonly name: string;
  readonly narration: string;
  /** 화면에 나오는 글. */
  readonly screen: string;
}

export function scriptItems(script: ScriptData): CheckItem[] {
  return script.sections.map((s) => ({ id: s.id, name: s.name, narration: s.narration, screen: s.onScreenText }));
}

export function visualItems(visual: EpisodeVisual): CheckItem[] {
  return visual.scenes.map((s) => ({
    id: s.id,
    name: s.heading ?? s.id,
    narration: s.beats.map((b) => b.say).join(' '),
    // 자리와 크기는 내용이 아니다
    screen: [
      s.heading ?? '',
      ...s.elements.map((e) => JSON.stringify({ ...e, at: undefined, size: undefined })),
      ...(s.world == null || s.world.items.length === 0 ? [] : [JSON.stringify(s.world.items)]),
      ...(s.world?.model?.parts.flatMap((p) => p.labels) ?? []),
      ...s.beats.flatMap((b) => (b.overlay == null ? [] : [JSON.stringify(b.overlay)])),
    ]
      .join('\n')
      .trim(),
  }));
}

/** 그 덩이에 있는 글인가. 띄어쓰기, 줄바꿈, 꾸밈 표시는 보지 않는다. */
export function hasQuote(item: CheckItem, quote: string): boolean {
  const wanted = plain(quote);
  return wanted !== '' && (plain(item.narration).includes(wanted) || plain(item.screen).includes(wanted));
}

function plain(text: string): string {
  return text.normalize('NFC').replace(/[\s*`"'\\]/g, '');
}
