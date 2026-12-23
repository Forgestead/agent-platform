import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { listen } from '../src/http/listen.ts';
import { cleanEnv } from '../src/platform/child-env.ts';
import { deadline } from '../src/platform/deadline.ts';
import { LOOPBACK_MAX_BYTES, loopbackGet } from '../src/platform/loopback-http.ts';

const never = new AbortController().signal;

interface RawServer {
  readonly port: number;
  readonly server: Server;
  /** 받은 TCP 연결 수(요청을 보냈든 아니든) */
  connections(): number;
  close(): Promise<void>;
}

/** 받은 바이트와 무관하게 정해진 글을 돌려주는 날 TCP 서버. `onRequest` 는 요청 머리글을 다 받은 뒤에 불린다. */
async function rawServer(onRequest: (socket: Socket) => void): Promise<RawServer> {
  const sockets = new Set<Socket>();
  let connections = 0;
  const server = createServer((socket) => {
    connections += 1;
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    // 요청 머리글을 다 받은 뒤에 답한다
    let seen = '';
    socket.on('data', (chunk: Buffer) => {
      seen += chunk.toString('latin1');
      if (seen.includes('\r\n\r\n')) {
        seen = '';
        onRequest(socket);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('포트를 알 수 없습니다.');
  }
  return {
    port: address.port,
    server,
    connections: () => connections,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => resolve());
      }),
  };
}

describe('이 PC 의 포트에 GET', () => {
  test('상태와 본문을 받는다(GET, Host 는 127.0.0.1:<포트>, 연결은 닫는다)', async () => {
    const seen: Array<Record<string, string | null>> = [];
    const server = listen(0, (req) => {
      seen.push({
        method: req.method,
        path: new URL(req.url).pathname + new URL(req.url).search,
        host: req.headers.get('host'),
        accept: req.headers.get('accept'),
        connection: req.headers.get('connection'),
      });
      return Response.json({ id: 'research', 이름: '연구' });
    });
    try {
      const res = await loopbackGet(server.port, '/api/platforms/self?x=1', never);
      expect(res.status).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ id: 'research', 이름: '연구' });
      expect(seen).toEqual([
        {
          method: 'GET',
          path: '/api/platforms/self?x=1',
          host: `127.0.0.1:${server.port}`,
          accept: 'application/json',
          connection: 'close',
        },
      ]);
    } finally {
      await server.server.stop(true);
    }
  });

  test('200 이 아닌 상태도 그대로 준다. 리다이렉트는 따르지 않는다', async () => {
    let followed = 0;
    const target = listen(0, () => {
      followed += 1;
      return new Response('옮겨 간 곳');
    });
    const server = listen(0, (req) =>
      new URL(req.url).pathname === '/moved'
        ? new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${target.port}/` } })
        : new Response('없음', { status: 404 }),
    );
    try {
      expect(await loopbackGet(server.port, '/nothing', never)).toEqual({ status: 404, body: '없음' });
      expect((await loopbackGet(server.port, '/moved', never)).status).toBe(302);
      expect(followed).toBe(0);
    } finally {
      await server.server.stop(true);
      await target.server.stop(true);
    }
  });

  // Bun 의 fetch 는 HTTP_PROXY 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보낸다(1.3.14 실측). 이 함수는 바로 간다.
  // Bun 이 프록시 환경변수를 처음 쓸 때 읽어 두므로 자식 프로세스로 본다.
  test('프록시 환경변수가 있어도 프록시를 거치지 않는다(같은 환경의 fetch 는 프록시로 간다)', async () => {
    let proxied = 0;
    const proxy = listen(0, () => {
      proxied += 1;
      return new Response('프록시가 답함');
    });
    const target = listen(0, () => new Response('바로 답함'));
    try {
      const address = `http://127.0.0.1:${proxy.port}`;
      const child = Bun.spawn(
        [process.execPath, '--no-env-file', join(import.meta.dir, 'support', 'loopback-proxy-child.ts'), String(target.port)],
        {
          env: {
            ...cleanEnv(process.env, ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']),
            HTTP_PROXY: address,
            http_proxy: address,
          },
          stdout: 'pipe',
          stderr: 'inherit',
        },
      );
      const out = await new Response(child.stdout).text();
      expect(await child.exited).toBe(0);
      // fetch 쪽이 깨지면(Bun 이 127.0.0.1 을 바로 보내게 되면) 소켓을 직접 여는 이유가 없어진 것이다
      expect(JSON.parse(out)).toEqual({ loopback: '바로 답함', fetch: '프록시가 답함' });
      expect(proxied).toBe(1);
    } finally {
      await proxy.server.stop(true);
      await target.server.stop(true);
    }
  });

  test('아무도 듣지 않는 포트면 던진다', async () => {
    const gone = listen(0);
    const port = gone.port;
    await gone.server.stop(true);
    const d = deadline(3000);
    try {
      await expect(loopbackGet(port, '/', d.signal)).rejects.toThrow();
    } finally {
      d.clear();
    }
  });

  test('신호로 끊기면 그 이유로 던진다(이미 끊긴 신호면 붙지도 않는다)', async () => {
    const silent = await rawServer(() => {});
    try {
      const d = deadline(40);
      const began = performance.now();
      await expect(loopbackGet(silent.port, '/', d.signal)).rejects.toThrow('시간 초과');
      expect(performance.now() - began).toBeLessThan(1500);
      expect(silent.connections()).toBe(1);

      // 붙었다가 끊는 것도 아니다: 서버가 받은 연결 수가 그대로다
      const aborted = new AbortController();
      aborted.abort(new Error('먼저 끊음'));
      await expect(loopbackGet(silent.port, '/', aborted.signal)).rejects.toThrow('먼저 끊음');
      await Bun.sleep(50);
      expect(silent.connections()).toBe(1);
    } finally {
      await silent.close();
    }
  });

  test('연결을 닫지 않는 서버여도 Content-Length 만큼 받으면 끝난다', async () => {
    const open = await rawServer((socket) => socket.write('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello-넘친 것은 버린다'));
    try {
      expect(await loopbackGet(open.port, '/', never)).toEqual({ status: 200, body: 'hello' });
    } finally {
      await open.close();
    }
  });

  test('길이를 모르는 응답은 연결이 닫힐 때까지를 본문으로 본다', async () => {
    const closing = await rawServer((socket) => socket.end('HTTP/1.0 200 OK\r\nContent-Type: text/plain\r\n\r\n끝까지'));
    try {
      expect(await loopbackGet(closing.port, '/', never)).toEqual({ status: 200, body: '끝까지' });
    } finally {
      await closing.close();
    }
  });

  test.each([
    ['HTTP 가 아닌 답', 'SSH-2.0-OpenSSH_9.6\r\n'],
    ['머리글만 오다 끊김', 'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n'],
    ['본문이 다 오지 않음', 'HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\n짧다'],
    ['조각 전송', 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n'],
    ['잘못된 Content-Length', 'HTTP/1.1 200 OK\r\nContent-Length: -1\r\n\r\nhello'],
    ['잘못된 상태 줄', 'HTTP/1.1 999 Nope\r\nContent-Length: 0\r\n\r\n'],
    ['아무것도 보내지 않고 닫음', ''],
  ])('던진다: %s', async (_name, reply) => {
    const server = await rawServer((socket) => socket.end(reply));
    try {
      await expect(loopbackGet(server.port, '/', never)).rejects.toThrow();
    } finally {
      await server.close();
    }
  });

  test('상한을 넘는 응답은 던진다', async () => {
    const big = listen(0, () => new Response('x'.repeat(LOOPBACK_MAX_BYTES + 1)));
    try {
      await expect(loopbackGet(big.port, '/', never)).rejects.toThrow('응응답이 너무 큽니다');
    } finally {
      await big.server.stop(true);
    }
  });

  test('포트와 경로를 검사한다(요청 줄에 다른 것을 끼워 넣지 못한다)', async () => {
    for (const port of [0, 65536, 80.5, Number.NaN]) {
      await expect(loopbackGet(port, '/', never)).rejects.toThrow(RangeError);
    }
    for (const path of ['', 'api', '/a b', '/a\r\nHost: example.com', '/a#b', '/한글', 'http://example.com/']) {
      await expect(loopbackGet(18777, path, never)).rejects.toThrow(RangeError);
    }
  });
});
