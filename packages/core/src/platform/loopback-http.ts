/**
 * 이 PC(127.0.0.1)의 포트 하나에 보내는 작은 GET. 떠 있는 플랫폼의 확인 호출(`platform/peers.ts`)이 쓴다.
 *
 * `fetch` 를 쓰지 않는다. Bun 의 `fetch` 와 `node:http` 는 `HTTP_PROXY` 가 있으면 127.0.0.1 로 가는 요청도 프록시로 보냈다
 * (Bun 1.3.14 실측. `NO_PROXY` 에 127.0.0.1 이 있을 때만 바로 갔고, 요청마다 끄는 옵션은 없었다). 회사 프록시를 쓰는 PC 에서
 * 옆 플랫폼이 늘 꺼진 것으로 보이고, 요청이 PC 밖으로 나간다. 그래서 소켓을 직접 연다.
 *
 * - 주소는 받지 않는다. 포트와 경로만 받아 늘 127.0.0.1 로 붙는다. 리다이렉트를 따르는 코드가 없다.
 * - 응답은 `Connection: close` 로 받아 끝까지(또는 `Content-Length` 만큼) 읽는다. 조각 전송(chunked)은 풀지 않는다.
 * - `signal` 로 끊기면 소켓을 닫고 던진다. 상한은 부르는 쪽이 `platform/deadline.ts` 로 건다.
 */
import { connect } from 'node:net';

/** 받는 응답(머리글 포함)의 상한 */
export const LOOPBACK_MAX_BYTES = 16 * 1024;

export interface LoopbackResponse {
  readonly status: number;
  /** 본문(UTF-8) */
  readonly body: string;
}

const HEADER_END = Buffer.from('\r\n\r\n', 'latin1');
/** 경로는 `/` 로 시작하고 공백, 제어 문자, `#` 이 없어야 한다(요청 줄에 그대로 쓴다). */
const PATH = /^\/[\x21\x22\x24-\x7e]*$/;

export function loopbackGet(port: number, path: string, signal: AbortSignal): Promise<LoopbackResponse> {
  return new Promise<LoopbackResponse>((resolve, reject) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      reject(new RangeError(`포트는 1~65535 의 정수여야 합니다: ${port}`));
      return;
    }
    if (!PATH.test(path)) {
      reject(new RangeError('경로는 / 로 시작하고 공백이 없어야 합니다.'));
      return;
    }
    if (signal.aborted) {
      reject(reasonOf(signal));
      return;
    }
    const socket = connect({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;

    const finish = (result: LoopbackResponse | Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener('abort', onAbort);
      socket.destroy();
      if (result instanceof Error) {
        reject(result);
      } else {
        resolve(result);
      }
    };
    const onAbort = (): void => finish(reasonOf(signal));
    signal.addEventListener('abort', onAbort, { once: true });

    socket.on('connect', () => {
      socket.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n`);
    });
    socket.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > LOOPBACK_MAX_BYTES) {
        finish(new Error('응답이 너무 큽니다.'));
        return;
      }
      chunks.push(chunk);
      // 서버가 연결을 닫지 않아도 Content-Length 만큼 받았으면 끝낸다
      const parsed = parse(Buffer.concat(chunks), false);
      if (parsed !== null) {
        finish(parsed);
      }
    });
    socket.on('end', () => finish(parse(Buffer.concat(chunks), true) ?? new Error('HTTP 응답이 아닙니다.')));
    socket.on('error', (e) => finish(e));
    socket.on('close', () => finish(new Error('응답 전에 연결이 닫혔습니다.')));
  });
}

function reasonOf(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('중단');
}

/**
 * 받은 바이트를 응답으로 읽는다. 아직 다 오지 않았으면 null.
 * `ended` 면 연결이 닫힌 것이므로, 길이를 모르는 응답은 받은 데까지를 본문으로 본다.
 */
function parse(raw: Buffer, ended: boolean): LoopbackResponse | Error | null {
  const split = raw.indexOf(HEADER_END);
  if (split < 0) {
    return ended ? new Error('HTTP 응답이 아닙니다.') : null;
  }
  const [statusLine = '', ...headerLines] = raw.subarray(0, split).toString('latin1').split('\r\n');
  const status = /^HTTP\/1\.[01] ([1-5][0-9]{2})(?: |$)/.exec(statusLine);
  if (status === null) {
    return new Error('HTTP 응답이 아닙니다.');
  }
  const headers = new Map<string, string>();
  for (const line of headerLines) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  if (headers.has('transfer-encoding')) {
    return new Error('조각 전송 응답은 읽지 않습니다.');
  }
  const body = raw.subarray(split + HEADER_END.length);
  const declared = headers.get('content-length');
  if (declared !== undefined) {
    if (!/^[0-9]{1,6}$/.test(declared)) {
      return new Error('Content-Length 가 잘못됐습니다.');
    }
    const length = Number(declared);
    if (body.length < length) {
      return ended ? new Error('본문이 다 오지 않았습니다.') : null;
    }
    return { status: Number(status[1]), body: body.subarray(0, length).toString('utf8') };
  }
  return ended ? { status: Number(status[1]), body: body.toString('utf8') } : null;
}
