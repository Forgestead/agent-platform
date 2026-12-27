import type { ClaimStanding, ClaimStatus, RecapView } from '@api/harness.ts';
import type { PaperView } from '@api/paper.ts';
import type { OverviewView, TimelineItem } from '@api/views.ts';
import { expect, test } from 'bun:test';

import { claimTiles, tilesNote } from '../src/screens/overview/claim-tiles.ts';
import { recapLines, timelineLines } from '../src/screens/overview/recent.ts';
import { stageNumbers } from '../src/screens/overview/stage-numbers.ts';

const claim = (id: string, standing: ClaimStanding, support = 0, verified = 0): ClaimStatus => ({
  id,
  title: `${id} 제목`,
  standing,
  support: { total: support, verified },
  refute: { total: 0, verified: 0 },
  open: 0,
  documentOnly: 0,
  criteria: [],
  trials: 0,
  judged: 0,
});
const counts: OverviewView['counts'] = {
  referencesDone: 12,
  referencesTotal: 14,
  candidatesPending: 1,
  experimentsDone: 3,
  experimentsFailed: 0,
  experimentsActive: 2,
  findings: 5,
};
const claims = [claim('H1', 'SUPPORTED', 1), claim('H2', 'OPEN')];

test('지금 단계의 숫자: 작성부터는 원고, 그 앞은 연구에서 센다', () => {
  const paper = {
    sentences: Array.from({ length: 10 }, () => ({})),
    counts: { OK: 3, ACCEPTED: 1, PROBLEM: 2, STALE: 0, UNVERIFIED: 4, UNCHECKED: 0 },
    missing: [],
    trace: null,
  } as unknown as PaperView;
  const text = (stage: Parameters<typeof stageNumbers>[0]['stage'], p: PaperView | null, venues = 0) =>
    stageNumbers({ stage, counts, claims, paper: p, venues }).map((n) => `${n.label} ${n.value}${n.unit}`);
  expect(text('WRITING', paper)).toEqual(['근거를 확인한 문장 4/ 10', '수정할 문장 2개', '원고에 빠진 내용 0개', '투고처 없음']);
  expect(text('SUBMISSION', paper, 2).at(-1)).toBe('투고처 2곳');
  // 원고를 아직 읽지 못했거나 비었으면 연구의 숫자를 보인다
  expect(text('WRITING', null)[0]).toBe('근거가 있는 주장 1/ 2개');
  expect(text('LITERATURE', null)[0]).toBe('분석한 문헌 12/ 14편');
  expect(stageNumbers({ stage: 'TOPIC', counts: { ...counts, referencesTotal: 0 }, claims, paper: null, venues: 0 })[0]?.done).toBeNull();
});

test('주장 타일: 쉬운 이름이 있으면 앞세우고, 검증이 남은 것을 알린다', () => {
  const zero = { total: 0, confirmed: 0 };
  const check = {
    claim: 'H1',
    title: null,
    name: { name: '연결 정보', meaning: '뜻' },
    counts: { SUPPORTS: zero, CONTRADICTS: zero, OVERLAPS: zero },
    assessment: null,
  };
  const tiles = claimTiles([
    { id: 'CC', title: '핵심', status: null, check: null },
    { id: 'H1', title: '긴 제목', status: claims[0] ?? null, check },
    { id: 'H2', title: '둘째 제목', status: claims[1] ?? null, check: null },
  ]);
  expect(tiles.map((t) => [t.id, t.name, t.meaning, t.verified])).toEqual([
    ['H1', '연결 정보', '뜻', false],
    ['H2', '', '둘째 제목', true],
  ]);
  expect(claimTiles([{ id: 'H1', title: '제목', status: claims[0] ?? null, check }], new Set(['H1']))[0]?.pending).toBe(true);
  expect(tilesNote(tiles)).toBe('근거 있음 1, 아직 모름 1. 테두리가 점선인 1개는 근거의 독립 검증이 남았습니다.');
  expect(tilesNote(tiles.slice(1))).toBe('아직 모름 1.');
});

test('최근 달라진 것은 세 줄까지, 끝나지 않은 작업만 상태를 붙인다', () => {
  const job = (id: number, status: TimelineItem['status'], title: string) =>
    ({ id, kind: 'COMPARE', title, status, startedAt: null, createdAt: id, records: {} }) as unknown as TimelineItem;
  const lines = timelineLines([job(4, 'RUNNING', 'a'), job(3, 'DONE', 'b'), job(2, 'FAILED', 'c'), job(1, 'DONE', 'd')]);
  expect(lines.map((l) => [l.status, l.at])).toEqual([
    ['RUNNING', 4],
    [null, 3],
    ['FAILED', 2],
  ]);
  const recap: RecapView = {
    since: 0,
    days: 1,
    claims: [{ id: 'H1', title: '정확성', from: 'OPEN', to: 'SUPPORTED', verifiedBefore: 0, verifiedNow: 0 }],
    tasks: [],
    runs: { done: 0, failed: 0 },
    decisions: [],
    findings: ['f1', 'f2'],
    papers: 2,
  };
  expect(recapLines(recap).map((l) => l.text)).toEqual(['새 문헌 2편', '정확성: 아직 모름에서 근거 있음으로 바뀌었습니다.', 'f1']);
});
