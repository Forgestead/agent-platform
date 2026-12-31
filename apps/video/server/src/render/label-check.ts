import type { TextBox } from '../../stage/data.ts';
import { frameOf } from './theme.ts';

/** 3D 장면의 한 순간에 그린 글의 자리로 겹침과 잘림을 잰다. */

/** 이름이 이만큼 가리면 읽을 수 없다(이름 넓이에 대한 비율). */
const HIDDEN = 0.2;
/** 이름이 이보다 덜 보이면 잘린 것이고, `GONE` 보다도 덜 보이면 화면 밖으로 나간 것이다. */
const WHOLE = 0.92;
const GONE = 0.2;

export interface LabelProblems {
  readonly overlaps: readonly string[];
  readonly cuts: readonly string[];
}

const area = (b: Pick<TextBox, 'x0' | 'x1' | 'y0' | 'y1'>) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);

function shared(a: TextBox, b: Pick<TextBox, 'x0' | 'x1' | 'y0' | 'y1'>): number {
  return area({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
}

export function labelProblems(boxes: readonly TextBox[], tall = false): LabelProblems {
  const { width, height } = frameOf(tall);
  const screen = { x0: 0, y0: 0, x1: width, y1: height };
  const seen = boxes.filter((b) => area(b) > 0 && shared(b, screen) / area(b) > GONE);
  const overlaps: string[] = [];
  seen.forEach((a, i) => {
    for (const b of seen.slice(i + 1)) {
      // 얹은 글끼리는 자리가 정해져 있어 겹치지 않는다
      if ((a.over && b.over) || (a.group !== null && a.group === b.group)) {
        continue;
      }
      const names = [a, b].filter((x) => !x.over);
      if (shared(a, b) / Math.min(...names.map(area)) >= HIDDEN) {
        overlaps.push(`「${a.text}」과 「${b.text}」`);
      }
    }
  });
  const cuts = seen.filter((b) => !b.over && shared(b, screen) / area(b) < WHOLE).map((b) => `「${b.text}」`);
  return { overlaps, cuts };
}
