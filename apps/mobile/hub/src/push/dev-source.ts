import type { PeerFinder } from '../peers.ts';
import { readOptionalJson, readProductJson } from './product-read.ts';
import type { WaitingItem, WaitingSource } from './watcher.ts';

/** dev 현황 응답에서 쓰는 칸(dev `server/src/api/agent.ts` 의 `AgentOverview`, `IssueSessionView`) */
interface OverviewShape {
  readonly sessions?: readonly { readonly id?: unknown; readonly state?: unknown; readonly waiting?: unknown }[];
}
/** 질의 목록(dev `api/lists.ts` 의 `ResearchOverview`) */
interface AsksShape {
  readonly threads?: readonly { readonly id?: unknown; readonly state?: unknown; readonly followups?: unknown }[];
}
/** 작업 공간 목록(dev `api/lists.ts` 의 `WorkspaceOverview`) */
interface WorkspacesShape {
  readonly workspaces?: readonly { readonly id?: unknown; readonly waiting?: unknown; readonly runningThread?: unknown }[];
}

/** 후속 질문의 답도 새로 알리도록 스레드 id 와 후속 수를 하나의 수로 묶는다(후속은 1000개를 넘지 않는다). */
const FOLLOWUPS_MAX = 1000;

/** dev: 확인 대기 이슈 세션, 끝난 질의, 도구 실행 확인을 기다리는 작업 공간. */
export class DevWaitingSource implements WaitingSource {
  readonly platform = 'dev' as const;
  readonly #peers: PeerFinder;

  constructor(peers: PeerFinder) {
    this.#peers = peers;
  }

  async waiting(): Promise<readonly WaitingItem[] | null> {
    const ov = await readProductJson<OverviewShape>(this.#peers, 'dev', '/api/agent/overview?limit=50');
    const asks = ov === null ? null : await readOptionalJson<AsksShape>(this.#peers, 'dev', '/api/research?limit=20', {});
    const spaces = asks === null ? null : await readOptionalJson<WorkspacesShape>(this.#peers, 'dev', '/api/workspaces', {});
    // 도중에 꺼졌으면 반쪽 목록으로 비교하지 않는다
    return ov === null || asks === null || spaces === null
      ? null
      : [...waitingFromOverview(ov), ...finishedAsks(asks), ...waitingWorkspaces(spaces)];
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

export function finishedAsks(asks: AsksShape): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const t of Array.isArray(asks.threads) ? asks.threads : []) {
    if (typeof t.id === 'number' && (t.state === 'DONE' || t.state === 'FAILED')) {
      const followups = typeof t.followups === 'number' ? t.followups : 0;
      out.push({ platform: 'dev', id: t.id * FOLLOWUPS_MAX + followups, state: `ASK_${t.state}` });
    }
  }
  return out;
}

export function waitingWorkspaces(list: WorkspacesShape): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const w of Array.isArray(list.workspaces) ? list.workspaces : []) {
    if (typeof w.id === 'number' && typeof w.waiting === 'number' && w.waiting > 0) {
      out.push({ platform: 'dev', id: w.id, state: 'WORKSPACE_WAIT' });
    }
  }
  return out;
}
