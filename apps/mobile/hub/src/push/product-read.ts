import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import type { PeerFinder } from '../peers.ts';

const READ_TIMEOUT_MS = 10_000;
/** 응답 상한(목록에는 큰 칸이 비어 오거나 짧다) */
const BODY_MAX_BYTES = 2 * 1024 * 1024;

/** 제품이 200 이 아닌 답을 했다 */
export class ProductStatusError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ProductStatusError';
  }
}

/**
 * 떠 있는 제품의 `GET /api/…` 을 JSON 으로 읽는다. 허브 중계와 같은 소켓 클라이언트로 127.0.0.1 에 묻는다.
 * 제품이 떠 있지 않으면 null, 200 이 아니거나 너무 크면 던진다.
 */
export async function readProductJson<T>(peers: PeerFinder, platform: PlatformId, path: string): Promise<T | null> {
  const peer = await peers.find(platform);
  if (!peer.running || peer.port === null) {
    return null;
  }
  const port = peer.port;
  const text = await withDeadline(READ_TIMEOUT_MS, async (signal) => {
    const res = await forward({
      port,
      method: 'GET',
      path,
      headers: { accept: 'application/json' },
      body: new Uint8Array(),
      signal,
    });
    const body = await readLimited(res.body, BODY_MAX_BYTES, peer.label);
    if (res.status !== 200) {
      throw new ProductStatusError(res.status, `${peer.label} ${path.split('?')[0]} 가 ${res.status} 로 답했습니다.`);
    }
    return body;
  });
  return JSON.parse(text) as T;
}

async function readLimited(stream: ReadableStream<Uint8Array>, max: number, label: string): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Error(`${label} 응답이 너무 큽니다.`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** 그 판의 제품에 없는 API(404)면 null 대신 `missing` 을 돌려준다. 나머지는 {@link readProductJson} 과 같다. */
export async function readOptionalJson<T>(peers: PeerFinder, platform: PlatformId, path: string, missing: T): Promise<T | null> {
  try {
    return await readProductJson<T>(peers, platform, path);
  } catch (e) {
    if (e instanceof ProductStatusError && e.status === 404) {
      return missing;
    }
    throw e;
  }
}
