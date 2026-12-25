import { describe, expect, test } from 'bun:test';

import { ApiError } from '../src/lib/api.ts';
import { sendChunks } from '../src/lib/own-video.ts';

const never = new AbortController().signal;

describe('완성 파일을 조각으로 보내기', () => {
  test('차례로 보내고 진행을 알린다', async () => {
    const sent: [number, number][] = [];
    const seen: number[] = [];
    const send = (from: number, to: number) => (sent.push([from, to]), Promise.resolve({ received: to }));
    await sendChunks(25, 10, send, (n) => seen.push(n), never);
    expect(sent).toEqual([
      [0, 10],
      [10, 20],
      [20, 25],
    ]);
    expect(seen).toEqual([10, 20, 25]);
  });

  test('연결이 끊기면 같은 자리부터 다시 보내고, 서버의 거절은 그대로 던진다', async () => {
    let tries = 0;
    const flaky = (_: number, to: number) => (++tries === 2 ? Promise.reject(new ApiError(0, '끊김')) : Promise.resolve({ received: to }));
    await sendChunks(20, 10, flaky, () => {}, never, 0);
    expect(tries).toBe(3);
    tries = 0;
    const refused = () => (tries++, Promise.reject(new ApiError(409, '안 됨')));
    await expect(sendChunks(20, 10, refused, () => {}, never, 0)).rejects.toThrow('안 됨');
    expect(tries).toBe(1);
    const down = () => (tries++, Promise.reject(new ApiError(0, '끊김')));
    await expect(sendChunks(20, 10, down, () => {}, never, 0)).rejects.toThrow('끊김');
    expect(tries).toBe(5);
  });
});
