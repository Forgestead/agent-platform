import { expect, test } from 'bun:test';

import { canContinue, continueIdea, gapIdea, newExperimentHref, newExperimentOf } from '../src/screens/experiments/next-idea.ts';

test('이어서 새 실험: 「실험 NNN 「제목」에 이어: 결론」을 미리 채운다', () => {
  expect(continueIdea({ no: 3, title: 'Batch 64', conclusion: '메모리 부족으로 실패.\n\n배치 32 로 다시 해야 한다.' })).toBe(
    '실험 003 「Batch 64」에 이어: 메모리 부족으로 실패. 배치 32 로 다시 해야 한다.',
  );
  // 결론이 없으면 머리만(뒤는 사람이 적는다)
  expect(continueIdea({ no: 12, title: 'LR sweep', conclusion: null })).toBe('실험 012 「LR sweep」에 이어: ');
  expect(continueIdea({ no: 12, title: 'LR sweep', conclusion: '  ' })).toBe('실험 012 「LR sweep」에 이어: ');
});

test('결론의 마크다운 기호(줄 앞 #, -, > 와 **)는 떼고 채운다(문맥 프롬프트와 같은 함수)', () => {
  expect(continueIdea({ no: 1, title: 'Base', conclusion: '## 결론\n- 가설대로 **과적합**이 줄었다\n> 다음은 배치 32' })).toBe(
    '실험 001 「Base」에 이어: 결론 가설대로 과적합이 줄었다 다음은 배치 32',
  );
});

test('긴 결론은 앞 600자만 싣는다(주소에 실리는 글)', () => {
  const idea = continueIdea({ no: 1, title: 'T', conclusion: '가'.repeat(2000) });
  const body = idea.slice('실험 001 「T」에 이어: '.length);
  expect([...body].length).toBe(601);
  expect(body.endsWith('…')).toBe(true);
});

test('끝난 실험(완료, 실패, 중단)에서만 잇는다', () => {
  expect((['PLANNED', 'APPROVED', 'RUNNING', 'DONE', 'FAILED', 'ABORTED'] as const).filter(canContinue)).toEqual([
    'DONE',
    'FAILED',
    'ABORTED',
  ]);
});

test('공백에서 실험으로: 어느 문헌의 공백인지 함께 적는다', () => {
  expect(gapIdea('의료 영상에서 정규화 조합 비교가 없다')).toBe('문헌의 공백에서: 의료 영상에서 정규화 조합 비교가 없다');
  expect(gapIdea(' 도메인 이동을\n다루지 않음 ', 'How to train your ViT?')).toBe(
    '문헌 「How to train your ViT?」의 공백에서: 도메인 이동을 다루지 않음',
  );
});

test('새 실험 창의 주소: /experiments?new=1, 미리 채울 글은 idea 에', () => {
  expect(newExperimentHref()).toBe('/experiments?new=1');
  const href = newExperimentHref('실험 003 「A&B」에 이어: x=1');
  expect(href.startsWith('/experiments?new=1&idea=')).toBe(true);
  const q = new URL(href, 'http://127.0.0.1').searchParams;
  expect(newExperimentOf('experiments', q)).toEqual({ open: true, idea: '실험 003 「A&B」에 이어: x=1' });
});

test('주소에서 창 상태 읽기: 실험 탭에서 new 가 있을 때만 연다', () => {
  expect(newExperimentOf('experiments', new URLSearchParams('new=1'))).toEqual({ open: true, idea: '' });
  expect(newExperimentOf('experiments', new URLSearchParams(''))).toEqual({ open: false, idea: '' });
  expect(newExperimentOf('experiments', new URLSearchParams('idea=x'))).toEqual({ open: false, idea: '' });
  // 실험 화면은 다른 탭에서도 떠 있다(가려져 있을 뿐): 다른 탭의 쿼리를 읽지 않는다
  expect(newExperimentOf('chat', new URLSearchParams('new=1&idea=x'))).toEqual({ open: false, idea: '' });
  // 실험 상세(id)가 열려 있으면 목록의 창은 열지 않는다
  expect(newExperimentOf('experiments', new URLSearchParams('id=3&new=1'))).toEqual({ open: false, idea: '' });
});
