import { expect, test } from 'bun:test';

import { stripMarkdown } from '../src/api/plain-text.ts';

test('마크다운 기호 떼기: 줄 앞의 머리(#), 목록(-), 인용(>)과 굵게(**)', () => {
  expect(stripMarkdown('## 결론\n가설대로 **과적합**이 줄었다')).toBe('결론\n가설대로 과적합이 줄었다');
  expect(stripMarkdown('- 첫째\n  - 둘째\n> 인용\n> - 인용 속 목록')).toBe('첫째\n둘째\n인용\n인용 속 목록');
  // 줄 앞 기호만: 글 가운데의 #, -, > 는 그대로
  expect(stripMarkdown('정확도 0.8 -> 0.9 (#3 실험), a > b')).toBe('정확도 0.8 -> 0.9 (#3 실험), a > b');
  // 빈칸 없는 #, 음수, >= 는 기호가 아니다
  expect(stripMarkdown('#3 실험\n-0.05 손실\n>= 0.9 정확도')).toBe('#3 실험\n-0.05 손실\n>= 0.9 정확도');
  expect(stripMarkdown('')).toBe('');
});
