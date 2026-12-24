import { expect, test } from 'bun:test';

import { checkNote, countTexts, proposalIdea } from '../src/screens/overview/claim-check.ts';

test('편수: 없는 것은 빼고, 모두 확인하지 않았으면 확인한 수를 함께 적는다', () => {
  const none = { total: 0, confirmed: 0 };
  expect(
    countTexts({ SUPPORTS: { total: 2, confirmed: 1 }, CONTRADICTS: { total: 1, confirmed: 1 }, OVERLAPS: none }).map((c) => c.text),
  ).toEqual(['뒷받침 2편(확인 1편)', '어긋남 1편']);
  expect(countTexts({ SUPPORTS: none, CONTRADICTS: none, OVERLAPS: none })).toEqual([]);
});

test('안내: 비교한 편수를 늘 적고, 점검 뒤에 바뀌었으면 다시 점검하라고 한다', () => {
  expect(checkNote({ checkedAt: null, stale: false, compared: 15 })).toContain('15편 안에서');
  expect(checkNote({ checkedAt: 1, stale: false, compared: 15 })).toBe('비교한 선행연구 15편 안에서의 판단입니다.');
  expect(checkNote({ checkedAt: 1, stale: true, compared: 15 })).toContain('다시 점검하세요');
});

test('시작하거나 실험으로 넘길 글에 어느 주장에서 왔는지 적는다', () => {
  expect(proposalIdea({ claim: 'H2' }, { title: '좁힌다', brief: '무엇을' })).toBe('H2 방향 점검에서: 좁힌다\n무엇을');
});
