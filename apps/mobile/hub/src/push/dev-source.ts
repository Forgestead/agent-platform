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

/** 알림함(dev `api/common.ts` 의 `NotificationList`, 최근 60건) */
interface NoticesShape {
  readonly items?: readonly { readonly id?: unknown; readonly kind?: unknown; readonly level?: unknown; readonly title?: unknown }[];
}

/** 후속 질문의 답도 새로 알리도록 스레드 id 와 후속 수를 하나의 수로 묶는다(후속은 1000개를 넘지 않는다). */
const FOLLOWUPS_MAX = 1000;

/** dev: 확인 대기 이슈 세션, 끝난 질의, 도구 실행 확인을 기다리는 작업 공간, 알림함의 끝과 오류와 안내. */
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
    const notices = spaces === null ? null : await readOptionalJson<NoticesShape>(this.#peers, 'dev', '/api/notifications', {});
    // 도중에 꺼졌으면 반쪽 목록으로 비교하지 않는다
    return ov === null || asks === null || spaces === null || notices === null
      ? null
      : [...waitingFromOverview(ov), ...finishedAsks(asks), ...waitingWorkspaces(spaces), ...noticeItems(notices)];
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

/**
 * 알림함에서 알릴 것. 확인 대기와 질의의 끝은 위에서 따로 알리고, 진행 안내(큐 추가, 분석 시작 등)와 사람이 멈춘 것은 알리지 않는다.
 * 종류를 따로 주지 않는 글은 제목의 머리말로 가른다(dev `notify/notifications.ts` 의 `issueLevel` 과 같은 글이다).
 */
export function noticeItems(list: NoticesShape): WaitingItem[] {
  const out: WaitingItem[] = [];
  for (const n of Array.isArray(list.items) ? list.items : []) {
    if (typeof n.id === 'number' && typeof n.kind === 'string' && typeof n.level === 'string' && typeof n.title === 'string') {
      const state = noticeState(n.kind, n.level, n.title);
      if (state !== null) {
        out.push({ platform: 'dev', id: n.id, state });
      }
    }
  }
  return out;
}

function noticeState(kind: string, level: string, title: string): string | null {
  switch (kind) {
    case 'issue':
      if (title.startsWith('⏰')) {
        return 'WAIT_REMIND';
      }
      if (title.startsWith('PR 올림')) {
        return 'PR_OPENED';
      }
      if (level === 'ok') {
        return 'ISSUE_DONE';
      }
      if (title.startsWith('실패 ')) {
        return 'ISSUE_FAILED';
      }
      if (title.includes('사용량 한도')) {
        return level === 'warn' ? 'USAGE_LIMIT' : null;
      }
      return level === 'warn' && !title.includes('(사용자 요청)') ? 'ISSUE_NOTE' : null;
    case 'workspace':
      return level === 'ok' ? 'WORKSPACE_DONE' : level === 'err' ? 'WORKSPACE_FAILED' : null;
    case 'research':
      return level === 'err' && title.startsWith('루틴 ') ? 'ROUTINE_FAILED' : null;
    case 'system':
      // 이슈의 실패와 사용량 한도는 이슈 알림으로 이미 간다
      if (title.startsWith('오류: 이슈 에이전트') || title.startsWith('오류: Claude 사용량 한도')) {
        return null;
      }
      return level === 'err' ? 'SYSTEM_ERROR' : level === 'warn' ? 'SETTING_CHANGED' : null;
    default:
      return null;
  }
}
