import { describe, expect, test } from 'bun:test';

import sample from '../scripts/samples/raid-0.json' with { type: 'json' };
import { partRect, refRect } from '../src/render/geometry.ts';
import { checkVisual, visibleBeats } from '../src/render/visual-check.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';

/** 장면 하나짜리 설계(기본값은 zod 가 채운다). */
function one(elements: unknown[], beats: unknown[] = [{ say: '안녕하세요.' }], heading: string | null = '제목') {
  return parseEpisodeVisual({ title: '시험', scenes: [{ id: 'a', heading, elements, beats }] });
}

const box = (id: string, at: [number, number], size: [number, number] = [2, 1]) => ({ id, kind: 'box', at, size, label: id });

describe('화면 설계 모양', () => {
  test('시료 설계는 모양과 뜻 검사를 모두 통과한다', () => {
    const visual = parseEpisodeVisual(sample);
    expect(checkVisual(visual)).toEqual([]);
  });

  test('기본값을 채운다(글 꾸밈 body, 상자 round, 박자 show 빈 목록)', () => {
    const v = one([{ id: 't', kind: 'text', at: [1, 2], size: [4, 1], text: '글' }, box('b', [6, 2])]);
    const [t, b] = v.scenes[0]!.elements;
    expect(t).toMatchObject({ style: 'body', align: 'left' });
    expect(b).toMatchObject({ shape: 'round', tone: 'blue', sub: null });
    expect(v.scenes[0]!.beats[0]).toEqual({
      say: '안녕하세요.',
      show: [],
      focus: [],
      hide: [],
      shot: null,
      overlay: null,
      hold: 0,
    });
  });

  test('id 꼴이 아니면 모양 검사에서 걸린다', () => {
    expect(() => one([box('Disk0', [1, 2])])).toThrow();
    expect(() => one([], [{ say: '말', show: ['a..b'] }])).toThrow();
  });
});

describe('화면 설계 뜻 검사', () => {
  test('없는 요소, 없는 부분을 가리키면 이유를 돌려준다', () => {
    const v = one(
      [{ id: 'list', kind: 'bullets', at: [1, 2], size: [6, 3], items: ['하나', '둘'] }],
      [{ say: '말', show: ['nope', 'list.3'], focus: ['list.x'] }],
    );
    const problems = checkVisual(v);
    expect(problems.some((p) => p.includes('없는 요소 nope'))).toBe(true);
    expect(problems.some((p) => p.includes('부분 3'))).toBe(true);
    expect(problems.some((p) => p.includes('부분 x'))).toBe(true);
  });

  test('요소 id 가 겹치거나 화살표 끝이 화살표면 거절한다', () => {
    const v = one([
      box('a1', [1, 2]),
      box('a1', [5, 2]),
      { id: 'x', kind: 'arrow', from: 'a1', to: 'y' },
      { id: 'y', kind: 'arrow', from: 'a1', to: 'a1' },
    ]);
    const problems = checkVisual(v);
    expect(problems).toContain('장면 a: 요소 id a1 가 겹칩니다.');
    expect(problems.some((p) => p.includes('화살표 x 의 끝 y 이 화살표'))).toBe(true);
    expect(problems.some((p) => p.includes('화살표 y 의 시작과 끝이 같습니다'))).toBe(true);
  });

  test('제목 띠와 바닥 여백, 화면 오른쪽 밖은 화면 밖이다', () => {
    expect(checkVisual(one([box('b', [1, 0.5])])).some((p) => p.includes('화면 밖'))).toBe(true);
    expect(checkVisual(one([box('b', [1, 0.5])], undefined, null))).toEqual([]);
    expect(checkVisual(one([box('b', [1, 8], [2, 1])])).some((p) => p.includes('화면 밖'))).toBe(true);
    expect(checkVisual(one([box('b', [15, 2], [2, 1])])).some((p) => p.includes('화면 밖'))).toBe(true);
  });

  test('같은 때 보이는 요소끼리 겹치면 거절하고, 하나가 사라진 뒤 나오면 넘긴다', () => {
    const els = [box('a', [1, 2], [3, 2]), box('b', [2, 3], [3, 2])];
    expect(checkVisual(one(els)).some((p) => p.includes('a 와 b'))).toBe(true);
    const swapped = one(els, [{ say: '하나' }, { say: '둘', hide: ['a'], show: ['b'] }]);
    expect(checkVisual(swapped)).toEqual([]);
  });

  test('격자, 표, 그래프의 개수가 맞지 않으면 거절한다', () => {
    const v = one([
      { id: 'g', kind: 'grid', at: [1, 2], size: [4, 2], rows: [['0', '1'], ['2']], colLabels: ['a'] },
      { id: 't', kind: 'table', at: [6, 2], size: [4, 2], header: ['a', 'b'], rows: [['1']] },
      { id: 'c', kind: 'chart', at: [11, 2], size: [4, 3], chart: 'bar', labels: ['x', 'y'], series: [{ name: 's', values: [1] }] },
    ]);
    const problems = checkVisual(v);
    expect(problems.some((p) => p.includes('칸 수가 같아야'))).toBe(true);
    expect(problems.some((p) => p.includes('colLabels'))).toBe(true);
    expect(problems.some((p) => p.includes('머리와 같은 칸 수'))).toBe(true);
    expect(problems.some((p) => p.includes('labels 수'))).toBe(true);
  });

  test('글이 자리에 크게 넘치면 거절한다(어림)', () => {
    const long = '가'.repeat(200);
    const v = one([{ id: 't', kind: 'text', at: [1, 2], size: [3, 1], text: long }]);
    expect(checkVisual(v).some((p) => p.includes('넘칩니다'))).toBe(true);
  });
});

describe('자리 계산', () => {
  test('격자의 줄, 칸, 한 칸 자리는 이름 자리를 뺀 몸통을 나눈다', () => {
    const v = one([
      {
        id: 'g',
        kind: 'grid',
        at: [0, 1],
        size: [8, 4],
        rows: [
          ['a', 'b', 'c', 'd'],
          ['e', 'f', 'g', 'h'],
        ],
        rowLabels: ['r0', 'r1'],
      },
    ]);
    const g = v.scenes[0]!.elements[0]!;
    // 줄 이름 열은 min(2, 8 x 0.25) = 2칸
    expect(partRect(g, 'r2')).toEqual({ x: 2, y: 3, w: 6, h: 2 });
    expect(partRect(g, 'c1')).toEqual({ x: 2, y: 1, w: 1.5, h: 4 });
    expect(partRect(g, 'r1c4')).toEqual({ x: 6.5, y: 1, w: 1.5, h: 2 });
    expect(partRect(g, 'r3')).toBeNull();
    expect(refRect(v.scenes[0]!, 'g.c2')).toEqual({ x: 3.5, y: 1, w: 1.5, h: 4 });
  });

  test('부분만 나오는 요소는 처음 부분이 나오는 박자부터 보인다', () => {
    const v = one(
      [{ id: 'l', kind: 'bullets', at: [1, 2], size: [6, 3], items: ['하나', '둘'] }],
      [{ say: '처음' }, { say: '둘째', show: ['l.2'] }, { say: '셋째', hide: ['l'] }],
    );
    expect(visibleBeats(v.scenes[0]!, 'l')).toEqual({ from: 1, to: 2 });
  });
});
