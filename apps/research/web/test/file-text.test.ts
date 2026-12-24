import { expect, test } from 'bun:test';

import { prettyText } from '../src/screens/experiments/file-text.ts';
import { nearestX } from '../src/screens/experiments/series.ts';

const view = (text: string, part: 'all' | 'head' = 'all') => ({ text, size: text.length, part });

test('한 줄 JSON 만 들여 쓰고, 이미 나뉜 것과 잘린 것과 깨진 것은 그대로 둔다', () => {
  expect(prettyText('a.json', view('{"lr":0.1}'))).toBe('{\n  "lr": 0.1\n}');
  expect(prettyText('a.json', view('{"lr":\n0.1}'))).toBe('{"lr":\n0.1}');
  expect(prettyText('a.json', view('{"lr":0.1}', 'head'))).toBe('{"lr":0.1}');
  expect(prettyText('a.json', view('{"lr":'))).toBe('{"lr":');
  expect(prettyText('a.jsonl', view('{"a":1}'))).toBe('{"a":1}');
});

test('로그의 터미널 색 코드는 뺀다', () => {
  expect(prettyText('t.log', view('\u001b[32mok\u001b[0m [1]'))).toBe('ok [1]');
});

test('가리킨 자리에 가장 가까운 점', () => {
  const lines = [
    {
      group: 'a',
      metric: 'm',
      points: [
        [0, 1],
        [10, 2],
      ] as const,
    },
  ];
  expect(nearestX(lines, 6)).toBe(10);
  expect(nearestX([], 6)).toBeNull();
});
