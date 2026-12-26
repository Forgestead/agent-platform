import type { FormCheck, SubmissionBoard, VenueView } from '@api/submission.ts';
import { expect, test } from 'bun:test';

import { checksText, daysText, dayText, elsewhere, lateText, splitChecks, todayOf, venueStep } from '../src/screens/study/submit.ts';

const check = (state: FormCheck['state'], label: string = state): FormCheck => ({ by: 'server', state, label, note: '' });
const venue = (id: number, results: (null | 'REJECTED')[]) =>
  ({
    id,
    name: `학회 ${id}`,
    submissions: results.map((result, i) => ({ id: i, versionId: 1, on: '2027-01-01', result, decidedOn: null, note: '' })),
  }) as unknown as VenueView;

test('마감과 날짜', () => {
  expect([12, 0, -3, null].map(daysText)).toEqual(['마감 12일 전', '오늘 마감', '마감 3일 지남', '마감일 없음']);
  expect(dayText('2027-03-01', '2027-01-01')).toBe('3월 1일');
  expect(dayText('2027-03-01', '2026-12-25')).toBe('2027년 3월 1일');
  expect(todayOf(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});

test('점검: 수정할 것을 먼저 보이고 통과한 것은 접는다', () => {
  const all = [check('ok'), check('warn'), check('info'), check('bad')];
  expect(splitChecks(all).open.map((c) => c.state)).toEqual(['bad', 'warn']);
  expect(splitChecks(all).rest.map((c) => c.state)).toEqual(['info', 'ok']);
  expect(checksText(all)).toContain('1개를 수정');
  expect(checksText([check('ok'), check('warn')])).toContain('직접 확인');
  expect(checksText([check('ok')])).toBe('규정에 어긋난 항목이 없습니다.');
});

test('다른 투고처에서 심사 중이면 알린다. 결과를 받은 곳은 뺀다', () => {
  const venues = [venue(1, []), venue(2, [null]), venue(3, ['REJECTED'])];
  expect(elsewhere({ venues }, 1)).toEqual(['학회 2']);
  expect(elsewhere({ venues }, 2)).toEqual([]);
});

test('늦은 단계', () => {
  const step = (id: 'draft' | 'trace', done: boolean, late: boolean) => ({ id, by: '2027-01-01', done, late });
  expect(lateText([step('draft', true, false), step('trace', false, true)])).toBe('예정보다 늦은 단계: 문장과 근거 확인');
  expect(lateText([step('draft', true, false)])).toBeNull();
});

test('투고처의 다음 할 일: 마감, 투고본, 규정, 양식, 제출의 차례', () => {
  const versions = [{ id: 2 }] as unknown as SubmissionBoard['versions'];
  const report = { state: 'DONE', versionId: 2, outdated: false, checks: [] as FormCheck[] };
  const step = (patch: object, vs = versions) =>
    venueStep(
      { submissions: [], reading: 'DONE', deadline: '2027-03-01', daysLeft: 9, stale: false, report, ...patch } as unknown as VenueView,
      vs,
    );
  expect(step({ deadline: null, daysLeft: null })).toContain('마감일');
  expect(step({ daysLeft: -1 })).toContain('지났습니다');
  expect(step({}, [])).toContain('투고본을 확정');
  expect(step({ stale: true })).toContain('규정 다시 확인');
  expect(step({ report: null })).toContain('점검 시작');
  expect(step({ report: { ...report, versionId: 1 } })).toContain('점검 시작');
  expect(step({ report: { ...report, checks: [check('bad')] } })).toContain('1개를 수정');
  expect(step({})).toContain('제출 기록');
  expect(step({ submissions: [{ result: null }] })).toContain('기다리고');
  expect(step({ submissions: [{ result: 'REJECTED' }] })).toBeNull();
});
