import { expect, test, vi } from 'vitest';

import { retry } from '../src/index';

test('성공할 때까지 다시 부른다', async () => {
  const run = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('1')).mockResolvedValue('됨');
  expect(await retry(run, { times: 3 })).toBe('됨');
  expect(run).toHaveBeenCalledTimes(2);
});

test('끝내 실패하면 마지막 오류를 던진다', async () => {
  const run = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('1')).mockRejectedValue(new Error('2'));
  await expect(retry(run, { times: 2 })).rejects.toThrow('2');
});
