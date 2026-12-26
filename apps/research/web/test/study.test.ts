import type { AttemptsView, AttemptView, JournalEntry } from '@api/study.ts';
import { expect, test } from 'bun:test';

import {
  attemptHref,
  attemptRows,
  attemptsText,
  dayTicks,
  entryHref,
  journalDays,
  monthLabel,
  paperText,
  splitFindings,
  studyView,
} from '../src/screens/study/study.ts';

const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).getTime();
const attempt = (patch: Partial<AttemptView>): AttemptView => ({
  key: 'r1',
  group: 'mini',
  title: 'mini #1',
  at: at(1),
  claims: ['H1'],
  judge: false,
  result: 'done',
  label: '완료',
  disturbed: false,
  runId: 1,
  experimentId: null,
  ...patch,
});
const entry = (patch: Partial<JournalEntry>): JournalEntry => ({
  kind: 'task',
  at: at(1),
  title: '작업',
  detail: '',
  tone: 'plain',
  claims: [],
  taskId: null,
  experimentId: null,
  runId: null,
  decision: null,
  ...patch,
});

test('주소의 화면: 모르는 값이면 현황', () => {
  expect(studyView(new URLSearchParams('view=map'))).toBe('map');
  expect(studyView(new URLSearchParams('view=lab'))).toBeNull();
  expect(monthLabel('2026-03')).toBe('2026년 3월');
});

test('일지: 날마다 묶고 종류로 거른다', () => {
  const list = [entry({ at: at(3) }), entry({ at: at(2, 20), kind: 'decision' }), entry({ at: at(2, 8) })];
  expect(journalDays(list, null).map((d) => d.entries.length)).toEqual([1, 2]);
  expect(journalDays(list, 'decision').map((d) => d.entries.length)).toEqual([1]);
  const run = (id: number, tone: 'plain' | 'bad') => entry({ kind: 'experiment', title: 'sweep', runId: id, tone, claims: [`H${id}`] });
  const runs = [run(2, 'plain'), entry({}), run(1, 'bad')];
  expect(journalDays(runs, null)[0]?.entries).toMatchObject([
    { detail: '2번 실행, 실패하거나 중단 1번', claims: ['H1', 'H2'] },
    { kind: 'task' },
  ]);
  expect(journalDays(runs, 'experiment')[0]?.entries).toHaveLength(2);
  expect(entryHref(entry({ taskId: 3 }))).toBe('/?task=3');
  expect(entryHref(entry({ runId: 2 }))).toBe('/experiments?run=2');
  expect(entryHref(entry({}))).toBeNull();
});

test('시도: 주장마다 한 줄, 여러 주장은 줄마다, 잇지 않은 것은 마지막 줄', () => {
  const d: AttemptsView = {
    items: [attempt({}), attempt({ key: 'r2', claims: ['H1', 'H2'], result: 'failed' }), attempt({ key: 'e1', claims: ['SC1'] })],
    claims: [
      { id: 'H1', title: '하나', standing: 'OPEN' },
      { id: 'H2', title: '둘', standing: 'OPEN' },
    ],
  };
  expect(attemptRows(d).map((r) => [r.id, r.dots.map((x) => x.x)])).toEqual([
    ['H1', [0, 1]],
    ['H2', [1]],
    ['그 밖', [2]],
  ]);
  expect(attemptsText(d.items)).toContain('모두 3번 시도했고 0번이');
  expect(attemptHref(attempt({ runId: null, experimentId: 5 }))).toBe('/experiments?id=5');
});

test('날짜 눈금은 날이 바뀐 자리에만, 겹치지 않게', () => {
  const items = [at(1), at(1, 10), at(2), at(3), at(4), at(5)].map((t) => attempt({ at: t }));
  expect(dayTicks(items).map((t) => t.x)).toEqual([0, 3]);
});

test('문헌 수는 있는 것만 적는다', () => {
  expect(paperText({ support: 2, refute: 0, overlap: 1 })).toBe('뒷받침 2편, 겹침 1편');
  expect(paperText({ support: 0, refute: 0, overlap: 0 })).toBe('없음');
});

test('일지: 발견이 많은 날만 발견을 따로 접고, 나머지는 순서대로 남긴다', () => {
  const entry = (kind: JournalEntry['kind'], title: string): JournalEntry => ({
    kind,
    title,
    at: at(1),
    detail: '',
    tone: 'plain',
    claims: [],
    taskId: null,
    experimentId: null,
    runId: null,
    decision: null,
  });
  const few = [entry('finding', 'a'), entry('paper', 'p'), entry('finding', 'b')];
  expect(splitFindings(few)).toEqual({ rest: few, folded: [] });
  const many = [...few, entry('finding', 'c'), entry('decision', 'd'), entry('finding', 'e')];
  expect(splitFindings(many).rest.map((e) => e.title)).toEqual(['p', 'd']);
  expect(splitFindings(many).folded.map((e) => e.title)).toEqual(['a', 'b', 'c', 'e']);
});
