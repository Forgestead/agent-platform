import { RELATIONS } from '@api/research.ts';
import type { ComparisonView, LiteratureRunView } from '@api/views.ts';
import { describe, expect, test } from 'bun:test';

import { NODE_R, radialLayout, textWidth } from '../src/screens/literature/map/radial.ts';
import {
  axisSummary,
  byOverlap,
  checkSummary,
  runStep,
  runText,
  shortName,
  themeTable,
  yearRange,
} from '../src/screens/literature/map/summary.ts';

const item = (id: number, extra: Partial<ComparisonView> = {}): ComparisonView => ({
  id,
  referenceId: id,
  referenceKey: `k${id}`,
  referenceTitle: `Paper ${id}`,
  referenceYear: 2020,
  authors: [`Ada Name${id}`],
  venue: null,
  url: null,
  file: null,
  relation: 'SAME_PROBLEM',
  overlap: 3,
  theme: '지연 예측',
  gist: null,
  overlapCheck: null,
  evidence: [],
  backs: false,
  coverage: [],
  basis: 'FULL_TEXT',
  similarities: [],
  differences: [],
  opportunities: [],
  relevance: 3,
  createdAt: 0,
  ...extra,
});

/** 문헌 `n`편을 관계와 겹침에 고루 나눈다. */
const many = (n: number) =>
  Array.from({ length: n }, (_, i) => item(i + 1, { relation: RELATIONS[i % RELATIONS.length]!, overlap: 1 + ((i * 7) % 5) }));

describe('관계도 자리', () => {
  const g = radialLayout(many(15), 760, 520);
  const dist = (n: { readonly x: number; readonly y: number }) => Math.hypot((n.x - g.cx) / g.rings[0]!.rx, (n.y - g.cy) / g.rings[0]!.ry);

  test('많이 겹칠수록 가운데에 가깝다', () => {
    const by = (o: number) => dist(g.nodes.find((n) => n.item.overlap === o)!);
    expect([5, 4, 3, 2, 1].map(by)).toEqual([5, 4, 3, 2, 1].map(by).sort((a, b) => a - b));
  });

  test.each([
    [15, 760, 520],
    [25, 1000, 520],
    [15, 326, 420],
  ])('문헌 %d편, 폭 %d: 점끼리 겹치지 않고 모두 화면 안에 있다', (n, w, h) => {
    const { nodes } = radialLayout(many(n), w, h);
    expect(nodes).toHaveLength(n);
    for (const [i, a] of nodes.entries()) {
      expect(a.x).toBeGreaterThan(NODE_R);
      expect(a.x).toBeLessThan(w - NODE_R);
      expect(a.y).toBeGreaterThan(NODE_R);
      expect(a.y).toBeLessThan(h - NODE_R);
      for (const b of nodes.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(NODE_R * 2);
      }
    }
  });

  test('이름은 서로 겹치지 않는 것만 적고, 넓으면 대부분 보인다', () => {
    const boxes = g.nodes.flatMap(({ label }) => {
      if (label === null) {
        return [];
      }
      const w = textWidth(label.text);
      const l = label.anchor === 'start' ? label.x : label.anchor === 'end' ? label.x - w : label.x - w / 2;
      return [{ l, r: l + w, t: label.y - 9, b: label.y + 2 }];
    });
    expect(boxes.length).toBeGreaterThanOrEqual(12);
    for (const [i, a] of boxes.entries()) {
      expect(boxes.slice(i + 1).some((b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b)).toBe(false);
    }
  });

  test('관계가 하나면 나누는 금이 없고, 겹침이 없는 옛 기록은 그리지 않는다', () => {
    const one = radialLayout([item(1), item(2, { overlap: null })], 600, 520);
    expect(one.nodes).toHaveLength(1);
    expect(one.sectors).toMatchObject([{ relation: 'SAME_PROBLEM', count: 1, edge: null }]);
  });
});

test('짧은 이름: 영문은 성, 한글은 그대로, 저자가 없으면 제목 앞부분', () => {
  expect(shortName(item(1, { authors: ['Patrick Lewis'] }))).toBe('Lewis 2020');
  expect(shortName(item(1, { authors: ['Lewis, Patrick'], referenceYear: null }))).toBe('Lewis');
  expect(shortName(item(1, { authors: ['김하늘'] }))).toBe('김하늘 2020');
  expect(shortName(item(1, { authors: [], referenceTitle: 'A Very Long Title Of A Paper' }))).toBe('A Very Long T… 2020');
});

test('겹침 순: 같으면 관련도, 최근 연도. 옛 기록은 뒤', () => {
  const list = [item(1, { overlap: null }), item(2, { overlap: 4 }), item(3, { overlap: 4, relevance: 5 }), item(4, { overlap: 5 })];
  expect(byOverlap(list).map((c) => c.id)).toEqual([4, 3, 2, 1]);
});

test('비교 기준: 다룬 문헌이 하나도 없어야 내 연구만의 요소. 비교한 적이 없으면 모른다', () => {
  const axes = ['가', '나', '다'].map((name) => ({ name, description: '' }));
  const cov = (a: 'FULL' | 'PARTIAL' | 'NONE', b: 'FULL' | 'PARTIAL' | 'NONE') => [
    { axis: '가', level: a },
    { axis: '나', level: b },
  ];
  const out = axisSummary({ axes, items: [item(1, { coverage: cov('NONE', 'PARTIAL') }), item(2, { coverage: cov('NONE', 'NONE') })] });
  expect(out.map((a) => [a.name, a.known, a.onlyMine])).toEqual([
    ['가', 2, true],
    ['나', 2, false],
    ['다', 0, false],
  ]);
});

test('연도순: 주제는 편수 순, 빈 해도 칸을 두고, 오래된 해는 모은다', () => {
  const t = themeTable([
    item(1, { referenceYear: 2021 }),
    item(2, { referenceYear: 2023 }),
    item(3, { referenceYear: null, theme: '정책' }),
    item(4, { referenceYear: 2023, theme: null }),
  ]);
  expect(t.columns.map((c) => c.label)).toEqual(['2021', '2022', '2023', '연도 미상']);
  expect(t.rows.map((r) => [r.theme, r.cells.map((c) => c.length)])).toEqual([
    ['지연 예측', [1, 0, 1, 0]],
    ['정책', [0, 0, 0, 1]],
    ['주제 없음', [0, 0, 1, 0]],
  ]);
  const old = themeTable([item(1, { referenceYear: 1998 }), item(2, { referenceYear: 2017 }), item(3, { referenceYear: 2024 })]);
  expect(old.columns.map((c) => c.label)).toEqual(['2017 이전', '2018', '2019', '2020', '2021', '2022', '2023', '2024']);
  expect(old.rows[0]?.cells[0]).toHaveLength(2);
  expect(yearRange([item(1, { referenceYear: 1998 }), item(2)])).toBe('1998–2020');
  expect(yearRange([item(1, { referenceYear: null })])).toBe('–');
});

test('찾기의 진행: 단계 번호와 한 줄 안내', () => {
  const run: LiteratureRunView = {
    id: 1,
    state: 'ADDING',
    found: 12,
    added: 4,
    held: 1,
    analyzed: 0,
    toAnalyze: 4,
    error: null,
    startedAt: 0,
    finishedAt: null,
  };
  expect(runStep(null)).toBeNull();
  expect(runStep(run)).toBe(1);
  expect(runText(run)).toContain('(5/12편)');
  expect(runStep({ ...run, state: 'DONE' })).toBeNull();
  expect(runText({ ...run, state: 'DONE' })).toBe('논문 12편을 찾아 4편을 서재에 추가했습니다.');
});

test('검증 요약: 볼 것이 남았으면 그것을, 다 봤으면 해석이 다른 것을 앞세운다', () => {
  const ev = (...states: ComparisonView['evidence'][number]['state'][]) => ({
    overlapCheck: null,
    evidence: states.map((state, i) => ({
      id: `E${i}`,
      stance: 'SUPPORTS' as const,
      claim: null,
      point: 'p',
      quote: null,
      page: null,
      verdict: null,
      correction: null,
      state,
    })),
  });
  expect(checkSummary(ev())).toBeNull();
  expect(checkSummary(ev('CONFIRMED', 'PENDING', 'DIFFERS'))).toBe('PENDING');
  expect(checkSummary(ev('CONFIRMED', 'DIFFERS'))).toBe('DIFFERS');
  expect(checkSummary({ ...ev('CONFIRMED'), overlapCheck: { state: 'NO_SOURCE', original: 4, note: null } })).toBe('NO_SOURCE');
});
