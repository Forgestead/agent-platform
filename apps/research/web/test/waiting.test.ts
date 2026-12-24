import { REFERENCE_STATUS_LABELS } from '@api/research.ts';
import { expect, test } from 'bun:test';

import { waitingItems } from '../src/screens/overview/waiting.ts';

test('확인할 일이 없으면 빈 목록이다', () => {
  expect(waitingItems({ experiments: [], runs: [], candidates: 0, failedReferences: [] })).toEqual([]);
});

test('있는 것만, 승인 대기 실험 -> 대기 후보 -> 분석 실패 차례로', () => {
  const items = waitingItems({
    experiments: [
      { id: 7, no: 4, title: 'Batch 32' },
      { id: 9, no: 5, title: 'Label smoothing' },
    ],
    runs: [],
    candidates: 3,
    failedReferences: [{ id: 12, title: 'scanned-notes' }],
  });
  expect(items.map((i) => [i.key, i.label, i.count])).toEqual([
    ['experiments', '실험 계획 승인 2건', 2],
    ['candidates', '새 문헌 후보 3편', 3],
    ['references', '문헌 분석 실패 1편', 1],
  ]);
  // 문헌 상태 이름은 서재 표와 같은 라벨을 쓴다
  expect(items[2]?.label).toContain(REFERENCE_STATUS_LABELS.FAILED);
  // 여러 개면 목록으로, 무엇인지는 풍선 글로
  expect(items[0]).toMatchObject({ href: '/experiments', hint: '계획을 보고 승인하거나 수정하세요: #004 Batch 32, #005 Label smoothing' });
  expect(items[1]).toMatchObject({ href: '/literature?tab=search', hint: '검색 후보를 서재에 추가하거나 무시하세요' });
  expect(items[2]).toMatchObject({ href: '/literature?tab=library&ref=12', hint: '다시 분석하거나 삭제하세요: scanned-notes' });
});

test('승인 대기 실험이 하나면 그 실험으로 바로 간다', () => {
  const [only] = waitingItems({ experiments: [{ id: 7, no: 4, title: 'Batch 32' }], runs: [], candidates: 0, failedReferences: [] });
  expect(only).toMatchObject({ key: 'experiments', count: 1, href: '/experiments?id=7' });
});

test('풍선 글의 이름은 앞 3개까지만 적는다', () => {
  const [refs] = waitingItems({
    experiments: [],
    runs: [],
    candidates: 0,
    failedReferences: [1, 2, 3, 4, 5].map((id) => ({ id, title: `p${id}` })),
  });
  expect(refs?.hint).toBe('다시 분석하거나 삭제하세요: p1, p2, p3 외 2개');
});
