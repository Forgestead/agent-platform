import { connect, type Socket } from 'node:net';

/**
 * 이 PC(127.0.0.1)의 제품으로 요청을 보내고 응답을 흘려 받는다(SSE 포함).
 *
 * `fetch` 나 `node:http` 를 쓰지 않는다. Bun 은 `HTTP_PROXY` 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보낸다
 * (`platform/loopback-http.ts` 머리 주석, Bun 1.3.14 실측). 그래서 소켓을 직접 연다.
 * `loopbackGet` 은 GET 하나, 16KB 까지라 중계에 쓰지 못한다. 폰 허브와 통합 틀이 함께 쓴다.
 *
 * - 주소는 받지 않는다. 포트만 받아 늘 127.0.0.1 로 붙고, 리다이렉트를 따르지 않는다.
 * - 요청은 `Connection: close` 로 보낸다. 응답 본문은 `Content-Length` 만큼, 조각 전송이면 풀어서, 둘 다 없으면 닫힐 때까지 읽는다.
 * - `signal` 로 끊으면 소켓을 닫는다(기기 해제, 폰이 연결을 끊음).
 */

export interface ForwardRequest {
  readonly port: number;
  readonly method: string;
  /** `/` 로 시작하는 경로와 쿼리 */
  readonly path: string;
  /** 보낼 머리글(Host, Connection, Content-Length 는 여기서 붙인다) */
  readonly headers: Readonly<Record<string, string>>;
  /** 큰 파일은 흐름으로 준다. 길이를 모르면 조각으로 나눠 보낸다. */
  readonly body: Uint8Array | { readonly stream: ReadableStream<Uint8Array>; readonly length: number | null };
  readonly signal: AbortSignal;
}

export interface ForwardResponse {
  readonly status: number;
  /** 소문자 이름 */
  readonly headers: ReadonlyMap<string, string>;
  readonly body: ReadableStream<Uint8Array>;
}

/** 응답 머리의 상한 */
export const HEAD_MAX_BYTES = 32 * 1024;

const PATH = /^\/[\x21-\x7e]*$/;
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_VALUE = /^[\t\x20-\x7e]*$/;

export function forward(req: ForwardRequest): Promise<ForwardResponse> {
  return new Promise<ForwardResponse>((resolve, reject) => {
    if (!Number.isInteger(req.port) || req.port < 1 || req.port > 65535) {
      reject(new RangeError(`포트는 1~65535의 정수여야 합니다: ${req.port}`));
      return;
    }
    if (!PATH.test(req.path) || !TOKEN.test(req.method)) {
      reject(new RangeError('요청 줄에 쓸 수 없는 메서드나 경로입니다.'));
      return;
    }
    const lines = [`${req.method} ${req.path} HTTP/1.1`, `Host: 127.0.0.1:${req.port}`, 'Connection: close'];
    for (const [name, value] of Object.entries(req.headers)) {
      if (!TOKEN.test(name) || !HEADER_VALUE.test(value)) {
        reject(new RangeError(`보낼 수 없는 머리글입니다: ${name}`));
        return;
      }
      lines.push(`${name}: ${value}`);
    }
    const { body: sent } = req;
    if (sent.length === null) {
      lines.push('Transfer-Encoding: chunked');
    } else if (sent.length > 0 || !['GET', 'HEAD'].includes(req.method)) {
      lines.push(`Content-Length: ${sent.length}`);
    }
    if (req.signal.aborted) {
      reject(new Error('중계를 끊었습니다.'));
      return;
    }
    const socket = connect({ host: '127.0.0.1', port: req.port });
    const parser = new ResponseParser(req.method === 'HEAD');
    let settled = false;
    let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
    const body = new ReadableStream<Uint8Array>({
      start: (c) => {
        controller = c;
      },
      cancel: () => {
        const C = process.env.CXL ?? '';
        if (C.includes('noclose')) controller = null;
        if (C.includes('defer')) setImmediate(() => socket.destroy());
        else if (C.includes('timer')) setTimeout(() => socket.destroy(), 20);
        else if (C.includes('micro')) queueMicrotask(() => socket.destroy());
        else if (C.includes('end')) socket.end();
        else if (C.includes('reset')) socket.resetAndDestroy();
        else if (C.includes('nothing')) void 0;
        else socket.destroy();
      },
    });
    const FIX = process.env.FWD_FIX ?? '';
    const fail = (e: Error): void => {
      if (FIX === 'defer') setImmediate(() => socket.destroy());
      else if (FIX === 'order') queueMicrotask(() => socket.destroy());
      else if (FIX === 'end') socket.end();
      else if (FIX === 'none') void 0;
      else socket.destroy();
      if (!settled) {
        settled = true;
        reject(e);
      } else {
        try {
          controller?.error(e);
        } catch {
          // 이미 닫힌 흐름
        }
      }
    };
    const onAbort = (): void => fail(new Error('중계를 끊었습니다.'));
    req.signal.addEventListener('abort', onAbort, { once: true });
    socket.on('connect', () => {
      const head = Buffer.from(`${lines.join('\r\n')}\r\n\r\n`, 'latin1');
      if (sent instanceof Uint8Array) {
        socket.write(Buffer.concat([head, Buffer.from(sent)]));
      } else {
        socket.write(head);
        // 받는 쪽이 끝까지 읽지 않고 답할 수 있다(크기 초과). 그 답은 살린다
        pump(sent.stream, sent.length === null, socket).catch((e: unknown) => {
          if (!settled) {
            fail(e instanceof Error ? e : new Error(String(e)));
          }
        });
      }
    });
    socket.on('data', (chunk: Buffer) => {
      try {
        const out = parser.push(chunk);
        if (!settled && parser.head !== null) {
          settled = true;
          resolve({ status: parser.head.status, headers: parser.head.headers, body });
        }
        for (const piece of out) {
          controller?.enqueue(piece);
        }
        if (parser.done) {
          finish(socket, controller);
        }
      } catch (e) {
        fail(e instanceof Error ? e : new Error(String(e)));
      }
    });
    socket.on('error', (e) => fail(e));
    socket.on('close', () => {
      req.signal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        reject(new Error('응답 머리를 받기 전에 연결이 닫혔습니다.'));
        return;
      }
      if (!parser.done && parser.needsLength) {
        try {
          controller?.error(new Error('응답 본문을 다 받기 전에 연결이 닫혔습니다.'));
        } catch {
          // 이미 닫힌 흐름
        }
        return;
      }
      finish(socket, controller);
    });
  });
}

/** 본문을 소켓이 받아 주는 만큼씩 보낸다. */
async function pump(stream: ReadableStream<Uint8Array>, chunked: boolean, socket: Socket): Promise<void> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done || socket.destroyed) {
        break;
      }
      if (value.length === 0) {
        continue;
      }
      const piece = chunked ? Buffer.concat([Buffer.from(`${value.length.toString(16)}\r\n`), value, Buffer.from('\r\n')]) : value;
      if (!socket.write(piece)) {
        await drained(socket);
      }
    }
    if (chunked && !socket.destroyed) {
      socket.write('0\r\n\r\n');
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function drained(socket: Socket): Promise<void> {
  return new Promise((done) => {
    const end = (): void => {
      socket.off('drain', end);
      socket.off('close', end);
      done();
    };
    socket.once('drain', end);
    socket.once('close', end);
  });
}

function finish(socket: Socket, controller: ReadableStreamDefaultController<Uint8Array> | null): void {
  try {
    controller?.close();
  } catch {
    // 이미 닫힌 흐름
  }
  socket.destroy();
}

interface Head {
  readonly status: number;
  readonly headers: Map<string, string>;
}

/** HTTP/1.1 응답 풀기: 머리, 그다음 본문(길이, 조각, 닫힐 때까지). */
export class ResponseParser {
  head: Head | null = null;
  done = false;
  #buf: Buffer = Buffer.alloc(0);
  #mode: 'length' | 'chunked' | 'close' = 'close';
  #left = 0;
  /** 조각 전송에서 지금 조각의 남은 바이트(-1 이면 다음 조각 크기 줄을 기다림, -2 면 조각 뒤 CRLF) */
  #chunkLeft = -1;
  readonly #noBody: boolean;

  constructor(noBody: boolean) {
    this.#noBody = noBody;
  }

  /** 닫힐 때 본문이 덜 왔으면 잘린 것인가 */
  get needsLength(): boolean {
    return this.#mode !== 'close';
  }

  push(chunk: Buffer): Uint8Array[] {
    this.#buf = this.#buf.length === 0 ? chunk : Buffer.concat([this.#buf, chunk]);
    const out: Uint8Array[] = [];
    if (this.head === null && !this.#readHead()) {
      return out;
    }
    while (!this.done && this.#buf.length > 0) {
      if (this.#mode === 'close') {
        out.push(this.#buf);
        this.#buf = Buffer.alloc(0);
      } else if (this.#mode === 'length') {
        const take = this.#buf.subarray(0, this.#left);
        out.push(take);
        this.#left -= take.length;
        this.#buf = this.#buf.subarray(take.length);
        this.done = this.#left === 0;
      } else if (!this.#chunk(out)) {
        break;
      }
    }
    return out;
  }

  #readHead(): boolean {
    const end = this.#buf.indexOf('\r\n\r\n', 0, 'latin1');
    if (end < 0) {
      if (this.#buf.length > HEAD_MAX_BYTES) {
        throw new Error('응답 머리가 너무 큽니다.');
      }
      return false;
    }
    const [statusLine = '', ...rest] = this.#buf.subarray(0, end).toString('latin1').split('\r\n');
    const m = /^HTTP\/1\.[01] (\d{3})/.exec(statusLine);
    if (m === null) {
      throw new Error('HTTP 응답이 아닙니다.');
    }
    const headers = new Map<string, string>();
    for (const line of rest) {
      const colon = line.indexOf(':');
      if (colon > 0) {
        const name = line.slice(0, colon).trim().toLowerCase();
        const value = line.slice(colon + 1).trim();
        headers.set(name, headers.has(name) ? `${headers.get(name)}, ${value}` : value);
      }
    }
    const status = Number(m[1]);
    this.head = { status, headers };
    this.#buf = this.#buf.subarray(end + 4);
    if (this.#noBody || status === 204 || status === 304 || (status >= 100 && status < 200)) {
      this.done = true;
    } else if ((headers.get('transfer-encoding') ?? '').toLowerCase().includes('chunked')) {
      this.#mode = 'chunked';
    } else if (headers.has('content-length')) {
      const n = Number(headers.get('content-length'));
      if (!Number.isSafeInteger(n) || n < 0) {
        throw new Error('응답 길이가 잘못되었습니다.');
      }
      this.#mode = 'length';
      this.#left = n;
      this.done = n === 0;
    }
    return true;
  }

  /** 조각 하나를 읽는다. 더 받아야 하면 false. */
  #chunk(out: Uint8Array[]): boolean {
    if (this.#chunkLeft === -2) {
      if (this.#buf.length < 2) {
        return false;
      }
      this.#buf = this.#buf.subarray(2);
      this.#chunkLeft = -1;
      return true;
    }
    if (this.#chunkLeft === -1) {
      const eol = this.#buf.indexOf('\r\n', 0, 'latin1');
      if (eol < 0) {
        if (this.#buf.length > 1024) {
          throw new Error('조각 크기 줄이 너무 깁니다.');
        }
        return false;
      }
      const size = Number.parseInt(this.#buf.subarray(0, eol).toString('latin1').split(';')[0]!.trim(), 16);
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new Error('조각 크기가 잘못되었습니다.');
      }
      this.#buf = this.#buf.subarray(eol + 2);
      if (size === 0) {
        // 끝 조각. 뒤따르는 머리(trailer)는 읽지 않는다(Connection: close)
        this.done = true;
        return false;
      }
      this.#chunkLeft = size;
      return true;
    }
    const take = this.#buf.subarray(0, this.#chunkLeft);
    out.push(take);
    this.#chunkLeft -= take.length;
    this.#buf = this.#buf.subarray(take.length);
    if (this.#chunkLeft === 0) {
      this.#chunkLeft = -2;
    }
    return this.#buf.length > 0;
  }
}
