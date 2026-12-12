import { describe, expect, test } from 'bun:test';

import { sseResponse, type SseChannel } from '../src/http/sse.ts';

/** dev `test/issue-event-bus.test.ts` 의 「SSE 응답」 묶음을 옮긴 것. */
describe('SSE 응답', () => {
  const decoder = new TextDecoder();
  const read = async (reader: { read(): Promise<{ value?: Uint8Array }> }) => decoder.decode((await reader.read()).value);

  test('이벤트를 형식대로 보내고, 끊기면 정리한다', async () => {
    let channel: SseChannel | null = null;
    let cleaned = 0;
    const res = sseResponse((c) => {
      channel = c;
      c.send('hello', '{"subscribers":1}');
      return () => {
        cleaned++;
      };
    });
    expect(res.headers.get('Content-Type')).toBe('text/event-stream; charset=utf-8');
    const reader = res.body!.getReader();
    expect(await read(reader)).toBe('event: hello\ndata: {"subscribers":1}\n\n');

    channel!.send('event', '{"id":5}', '5');
    expect(await read(reader)).toBe('event: event\nid: 5\ndata: {"id":5}\n\n');
    // 줄바꿈이 든 데이터는 줄마다 data:
    channel!.send('event', 'a\nb');
    expect(await read(reader)).toBe('event: event\ndata: a\ndata: b\n\n');

    await reader.cancel();
    expect(cleaned).toBe(1);
    // 끊긴 뒤의 전송은 조용히 버린다
    channel!.send('event', 'x');
    channel!.close();
    expect(cleaned).toBe(1);
  });

  test('유휴 연결에 주석 줄을 보낸다', async () => {
    const res = sseResponse(() => () => {}, { pingMs: 5 });
    const reader = res.body!.getReader();
    expect(await read(reader)).toBe(': ping\n\n');
    await reader.cancel();
  });

  test('읽지 않는 연결에 쌓이면 끊는다', async () => {
    let channel: SseChannel | null = null;
    let cleaned = 0;
    const res = sseResponse(
      (c) => {
        channel = c;
        return () => {
          cleaned++;
        };
      },
      { maxQueued: 3 },
    );
    const reader = res.body!.getReader();
    for (let i = 0; i < 10; i++) {
      channel!.send('event', String(i));
    }
    expect(cleaned).toBe(1);
    // 쌓여 있던 것까지 읽으면 끝난다
    let chunks = 0;
    while (!(await reader.read()).done) {
      chunks++;
    }
    expect(chunks).toBe(3);
  });

  test('열면서 바로 닫아도 정리는 한 번', async () => {
    let cleaned = 0;
    const res = sseResponse((c) => {
      c.close();
      return () => {
        cleaned++;
      };
    });
    expect((await res.body!.getReader().read()).done).toBe(true);
    expect(cleaned).toBe(1);
  });
});
