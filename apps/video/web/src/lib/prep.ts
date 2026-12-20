import { type PageRef, type Scene, SHOT_LABELS, SHOT_TYPES, type ShotType } from '@api/stage-data.ts';
import { spans, timeRange } from '@api/timecode.ts';

/**
 * 준비 목록(마무리 화면): 승인한 장면을 촬영/화면 종류별로 묶어 챙길 것을 체크한다. 묶음 차례는 `SHOT_TYPES` 차례,
 * 묶음 안은 장면 번호 차례다. 체크는 장면 판마다 브라우저에 남긴다(`KEYS.prepPrefix`).
 */
export interface PrepItem {
  readonly no: number;
  /** 영상 안의 시작~끝(`0:25~0:40`). */
  readonly time: string;
  readonly seconds: number;
  readonly visual: string;
  readonly note: string;
  readonly sources: readonly PageRef[];
}

export interface PrepGroup {
  readonly shot: ShotType;
  readonly label: string;
  readonly items: readonly PrepItem[];
}

export function prepGroups(scenes: readonly Scene[]): PrepGroup[] {
  const times = spans(scenes);
  const items = scenes.map((s, i) => ({
    scene: s,
    item: { no: s.no, time: timeRange(times[i]!), seconds: s.seconds, visual: s.visual, note: s.note, sources: s.sources },
  }));
  return SHOT_TYPES.map((shot) => ({
    shot,
    label: SHOT_LABELS[shot],
    items: items
      .filter((x) => x.scene.shot === shot)
      .map((x) => x.item)
      .sort((a, b) => a.no - b.no),
  })).filter((g) => g.items.length > 0);
}

/** 자료 자리를 글로(`a.pdf p.3`, `deck.pptx 슬라이드 2`, 지운 자료는 `자료 #9`). */
export function refText(r: PageRef, names: ReadonlyMap<number, string>): string {
  const file = names.get(r.assetId);
  if (file === undefined) {
    return `자료 #${r.assetId}`;
  }
  if (r.page === null) {
    return file;
  }
  return file.toLowerCase().endsWith('.pptx') ? `${file} 슬라이드 ${r.page}` : `${file} p.${r.page}`;
}

/** 붙여 넣을 수 있는 체크 목록 글(마크다운 체크 상자). 체크한 장면은 `[x]`. */
export function prepText(groups: readonly PrepGroup[], checked: ReadonlySet<number>, names: ReadonlyMap<number, string>): string {
  const lines: string[] = [];
  for (const g of groups) {
    if (lines.length > 0) {
      lines.push('');
    }
    lines.push(`## ${g.label} (${g.items.length})`);
    for (const it of g.items) {
      const extra = [
        it.sources.length > 0 ? `자료: ${it.sources.map((r) => refText(r, names)).join(', ')}` : '',
        it.note !== '' ? `메모: ${it.note}` : '',
      ].filter((x) => x !== '');
      const oneLine = it.visual.replace(/\s+/g, ' ').trim();
      lines.push(
        `- [${checked.has(it.no) ? 'x' : ' '}] 장면 ${it.no} (${it.time}) ${oneLine}${extra.length > 0 ? ` / ${extra.join(' / ')}` : ''}`,
      );
    }
  }
  return lines.join('\n');
}

/** 저장해 둔 체크(장면 번호 JSON 배열)를 읽는다. 깨졌으면 빈 것. */
export function parseChecked(raw: string | null): Set<number> {
  try {
    const v = raw === null ? [] : (JSON.parse(raw) as unknown);
    return new Set(Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []);
  } catch {
    return new Set();
  }
}
