import { describe, expect, test } from 'bun:test';

import { listen } from '../src/http/listen.ts';
import { forward, ResponseParser } from '../src/http/loopback-forward.ts';

function feed(raw: string, bytesPerPush: number, noBody = false): { parser: ResponseParser; body: string } {
  const parser = new ResponseParser(noBody);
  const buf = Buffer.from(raw, 'latin1');
  const out: Uint8Array[] = [];
  for (let i = 0; i < buf.length; i += bytesPerPush) {
    out.push(...parser.push(buf.subarray(i, i + bytesPerPush)));
  }
  return { parser, body: Buffer.concat(out).toString('latin1') };
}

describe('응답 풀기', () => {
  const chunked =
    'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nContent-Type: text/plain\r\n\r\n5\r\nhello\r\n6;x=1\r\n world\r\n0\r\n\r\n';

  test('조각 전송을 어느 경계에서 잘려 와도 푼다', () => {
    for (const n of [1, 2, 3, 7, 1000]) {
      const { parser, body } = feed(chunked, n);
      expect(body).toBe('hello world');
      expect(parser.done).toBe(true);
      expect(parser.head?.headers.get('content-type')).toBe('text/plain');
    }
  });

  test('Content-Length 만큼만 읽는다', () => {
    const { parser, body } = feed('HTTP/1.1 201 Created\r\nContent-Length: 3\r\n\r\nabcEXTRA', 2);
    expect(parser.head?.status).toBe(201);
    expect(body).toBe('abc');
    expect(parser.done).toBe(true);
  });

  test('길이가 없으면 닫힐 때까지 흘린다', () => {
    const { parser, body } = feed('HTTP/1.1 200 OK\r\n\r\ndata: 1\n\n', 4);
    expect(body).toBe('data: 1\n\n');
    expect(parser.done).toBe(false);
    expect(parser.needsLength).toBe(false);
  });

  test('204 와 HEAD 는 본문이 없다', () => {
    expect(feed('HTTP/1.1 204 No Content\r\n\r\n', 5).parser.done).toBe(true);
    expect(feed('HTTP/1.1 200 OK\r\nContent-Length: 10\r\n\r\n', 5, true).parser.done).toBe(true);
  });

  test('HTTP 가 아니거나 길이가 틀리면 던진다', () => {
    expect(() => feed('SSH-2.0\r\n\r\n', 100)).toThrow();
    expect(() => feed('HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\n', 100)).toThrow();
    expect(() => feed('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n', 100)).toThrow();
  });
});

describe('흐름으로 보내기', () => {
  const MB = 1024 * 1024;
  const big = (count: number): ReadableStream<Uint8Array> => {
    let left = count;
    return new ReadableStream({
      pull(c) {
        if (left-- > 0) {
          c.enqueue(new Uint8Array(MB).fill(7));
        } else {
          c.close();
        }
      },
    });
  };

  test('길이를 알든 모르든 큰 본문이 그대로 간다', async () => {
    const server = listen(0, async (req) => Response.json({ size: (await req.arrayBuffer()).byteLength }));
    try {
      for (const length of [20 * MB, null]) {
        const signal = new AbortController().signal;
        const body = { stream: big(20), length };
        const res = await forward({ port: server.port, method: 'POST', path: '/', headers: {}, body, signal });
        expect(await new Response(res.body).json()).toEqual({ size: 20 * MB });
      }
    } finally {
      await server.server.stop(true);
    }
  });

  test('흘려 받던 손님이 떠나도 프로세스는 그대로고 다음 흐름이 온다', async () => {
    let left = 0;
    const events = () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start: (c) => c.enqueue(new TextEncoder().encode('data: 1\n\n')),
          cancel: () => {
            left += 1;
          },
        }),
      );
    const product = listen(0, events);
    const get = () =>
      forward({ port: product.port, method: 'GET', path: '/', headers: {}, body: new Uint8Array(), signal: new AbortController().signal });
    const relay = listen(0, async () => new Response((await get()).body));
    try {
      for (let i = 1; i <= 3; i += 1) {
        const tab = new AbortController();
        const res = await fetch(`http://127.0.0.1:${relay.port}/`, { signal: tab.signal });
        await res.body!.getReader().read();
        tab.abort();
        for (let k = 0; k < 100 && left < i; k += 1) {
          await Bun.sleep(20);
        }
        expect(left).toBe(i);
      }
    } finally {
      await relay.server.stop(true);
      await product.server.stop(true);
    }
  });
});
