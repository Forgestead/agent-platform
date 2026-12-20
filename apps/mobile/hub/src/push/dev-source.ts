import type { PeerFinder } from '../peers.ts';
import { readProductJson } from './product-read.ts';
import type { WaitingItem, WaitingSource } from './watcher.ts';

/** dev 현황 응답에서 쓰는 칸(dev `server/src/api/agent.ts` 의 `AgentOverview`, `IssueSessionView`) */
interface OverviewShape {
  readonly sessions?: readonly { readonly id?: unknown; readonly state?: unknown; readonly waiting?: unknown }[];
}

/** dev 의 확인 대기 세션(`GET /api/agent/overview` 의 `waiting`). */
export class DevWaitingSource implements WaitingSource {
  readonly platform = 'dev' as const;
  readonly #peers: PeerFinder;

  constructor(peers: PeerFinder) {
    this.#peers = peers;
  }

  async waiting(): Promise<readonly WaitingItem[] | null> {
    const ov = await readProductJson<OverviewShape>(this.#peers, 'dev', '/api/agent/overview?limit=50');
    return ov === null ? null : waitingFromOverview(ov);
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
