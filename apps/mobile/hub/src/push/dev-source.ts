import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { forward } from '../http/loopback-forward.ts';
import type { PeerFinder } from '../peers.ts';
import type { WaitingItem, WaitingSource } from './watcher.ts';

/** dev 현황 응답에서 쓰는 칸(dev `server/src/api/agent.ts` 의 `AgentOverview`, `IssueSessionView`) */
interface OverviewShape {
  readonly sessions?: readonly { readonly id?: unknown; readonly state?: unknown; readonly waiting?: unknown }[];
}

const READ_TIMEOUT_MS = 10_000;
/** 현황 응답 상한(세션 50개, 목록에는 큰 칸이 비어 온다) */
const BODY_MAX_BYTES = 2 * 1024 * 1024;

/** dev 의 확인 대기 세션(`GET /api/agent/overview` 의 `waiting`). 허브 중계와 같은 소켓 클라이언트로 127.0.0.1 에 묻는다. */
export class DevWaitingSource implements WaitingSource {
  readonly #peers: PeerFinder;

  constructor(peers: PeerFinder) {
    this.#peers = peers;
  }

  async waiting(): Promise<readonly WaitingItem[] | null> {
    const peer = await this.#peers.find('dev');
    if (!peer.running || peer.port === null) {
      return null;
    }
    const port = peer.port;
    const text = await withDeadline(READ_TIMEOUT_MS, async (signal) => {
      const res = await forward({
        port,
        method: 'GET',
        path: '/api/agent/overview?limit=50',
        headers: { accept: 'application/json' },
        body: new Uint8Array(),
        signal,
      });
      const body = await readLimited(res.body, BODY_MAX_BYTES);
      if (res.status !== 200) {
        throw new Error(`dev 현황이 ${res.status} 로 답했습니다.`);
      }
      return body;
    });
    return waitingFromOverview(JSON.parse(text) as OverviewShape);
  }
}

export function waitingFromOverview(ov: OverviewShape): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const s of Array.isArray(ov.sessions) ? ov.sessions : []) {
    if (s.waiting === true && typeof s.id === 'number' && typeof s.state === 'string') {
      out.push({ platform: 'dev', id: s.id, state: s.state });
    }
  }
  return out;
}

async function readLimited(stream: ReadableStream<Uint8Array>, max: number): Promise<string> {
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
      throw new Error('dev 현황 응답이 너무 큽니다.');
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
