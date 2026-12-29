import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { WorkspaceOverview, WorkspaceThreadRow } from '../api/lists.ts';
import type { TurnDiffResult, WorkspaceThread } from '../api/workspace.ts';
import { INFO } from '../issue/event-bus.ts';
import { fileDiff } from './files-diff.ts';
import type { WorkspaceContext } from './service-context.ts';
import { isDirectory } from './service-shared.ts';
import type { ThreadRow } from './store.ts';
import { REVERTING } from './turns.ts';
import { eventId, isActive, mcpList, MODELS, skillList, turnView, type WorkspaceTurn } from './workspace.ts';

/** 대화 상세(모양은 화면과 함께 쓰는 `api/workspace.ts`). */
export type ThreadDetail = WorkspaceThread;

/** 지난 턴 보기와 되돌리기. */
export class WorkspaceHistory {
  readonly #c: WorkspaceContext;

  constructor(c: WorkspaceContext) {
    this.#c = c;
  }

  /**
   * 그 차례가 바꾼 파일을 요청 전 상태로 되돌린다(그 차례가 남긴 상태 그대로인 파일만 — 이후에 또 바뀐 파일은 건너뛴다).
   * 그 작업 공간에서 요청을 처리하거나 다른 되돌리기가 도는 중에는 하지 않는다(그동안 새 요청도 받지 않는다).
   */
  async revert(turnId: number): Promise<string> {
    this.#c.requireEnabled();
    const { store, events, checkpoints } = this.#c.d;
    const t = store.find(turnId);
    if (t === null) {
      throw new InputError(`요청을 찾을 수 없습니다: #${turnId}`);
    }
    if (store.findActiveIn(t.workspaceId).length > 0) {
      throw new InputError('이 폴더에서 요청을 처리하는 중입니다. 끝난 뒤 되돌리세요.');
    }
    const busy = this.#c.fileWork.get(t.workspaceId);
    if (busy !== undefined) {
      throw new InputError(`이 폴더의 ${busy} 중입니다. 끝난 뒤 되돌리세요.`);
    }
    const root = this.#c.root(t.workspaceId);
    this.#c.fileWork.set(t.workspaceId, REVERTING);
    let r: { restored: string[]; skipped: string[] };
    try {
      r = await checkpoints.revert(t.workspaceId, turnId, root);
    } finally {
      this.#c.fileWork.delete(t.workspaceId);
    }
    if (r.restored.length > 0) {
      store.markReverted(turnId);
    }
    events.emit(eventId(turnId), INFO, `되돌리기 — ${r.restored.length}개 되돌림, ${r.skipped.length}개 건너뜀`);
    log.info(`작업 공간 요청 #${turnId} 되돌리기: ${r.restored.length}개 되돌림, ${r.skipped.length}개 건너뜀`);
    let s = r.restored.length === 0 ? '되돌린 파일이 없습니다.' : `파일 ${r.restored.length}개를 요청 전 상태로 되돌렸습니다.`;
    if (r.skipped.length > 0) {
      s += `\n건너뜀 ${r.skipped.length}개: ${r.skipped.slice(0, 5).join(', ')}${r.skipped.length > 5 ? ' …' : ''}`;
    }
    return s;
  }

  /** 그 차례에서 이 파일이 바뀐 내용(요청 전 → 요청 후). 되돌리기 지점이 없으면 {@link InputError}. */
  async turnDiff(turnId: number, path: string): Promise<TurnDiffResult> {
    this.#c.requireEnabled();
    const t = this.#c.d.store.find(turnId);
    const sides = t === null ? null : this.#c.d.checkpoints.sides(t.workspaceId, turnId, path.trim().replaceAll('\\', '/'));
    if (sides === null) {
      throw new InputError('이 요청에서 바뀐 내용을 보관하고 있지 않습니다(오래되었거나 큰 폴더).');
    }
    if (sides.before === null && sides.after === null) {
      throw new InputError('큰 파일이라 내용을 보관하지 않았습니다.');
    }
    const kind = sides.before === null ? 'A' : sides.after === null ? 'D' : 'M';
    return { ...(await fileDiff(sides.before, sides.after)), path, turn: turnId, kind };
  }

  /** 홈 화면용: 모든 작업 공간의 최근 대화. */
  recent(limit: number): WorkspaceThreadRow[] {
    return this.#c.enabled ? this.#c.d.store.recentThreads(Math.max(1, Math.min(limit, 50))).map(threadRowView) : [];
  }

  /** 이슈 세션에서 시작한 대화. */
  ofIssue(issueSessionId: number): WorkspaceThreadRow[] {
    return this.#c.enabled ? this.#c.d.store.threadsOfIssue(issueSessionId, 50).map(threadRowView) : [];
  }

  /** 화면의 기본 정보: 작업 공간 목록(실행 중 여부·폴더 존재)과 모델·MCP·스킬 선택지. 가볍다(프로세스 호출 없음). */
  overview(): WorkspaceOverview {
    if (!this.#c.enabled) {
      return { enabled: false, reason: '꺼져 있습니다(WORKSPACE_ENABLED=false).' };
    }
    const { store, approvals, catalog, usage, config } = this.#c.d;
    const active = new Map<number, WorkspaceTurn>();
    for (const t of store.findActive()) {
      active.set(t.workspaceId, t);
    }
    const waitingNow = approvals.waitingTurns();
    const allMcp = catalog?.mcpNames() ?? [];
    const workspaces = store.workspaces().map((w) => {
      const a = active.get(w.id);
      return {
        id: w.id,
        name: w.name,
        path: w.path,
        mode: w.mode,
        mcp: mcpList(w, allMcp),
        skills: skillList(w),
        exists: isDirectory(w.path),
        runningThread: a === undefined ? null : a.threadId,
        waiting: a === undefined ? 0 : (waitingNow.get(a.id) ?? 0), // 사용자 확인을 기다리는 건수
      };
    });
    const limited = usage.isLimited();
    return {
      enabled: true,
      workspaces,
      models: MODELS,
      defaultModel: config.model ?? this.#c.d.models().devModel,
      mcpServers: catalog?.mcpServers() ?? [],
      skills: catalog?.skills() ?? [],
      limited,
      limitUntil: limited ? usage.limitUntilText() : null,
    };
  }

  /** 작업 공간의 대화 목록. */
  threads(workspaceId: number, limit: number): WorkspaceThreadRow[] {
    return this.#c.enabled ? this.#c.d.store.threads(workspaceId, Math.max(1, Math.min(limit, 200))).map(threadRowView) : [];
  }

  /** 대화 상세: 차례 전부(답변 포함) + 마지막 차례의 활동 로그(`afterEventId` 이후). 없으면 null. */
  thread(threadId: number, afterEventId: number): ThreadDetail | null {
    if (!this.#c.enabled) {
      return null;
    }
    const { store, checkpoints, events, approvals, agent } = this.#c.d;
    const items = store.findThread(threadId);
    const last = items.at(-1);
    if (last === undefined) {
      return null;
    }
    const live = isActive(last);
    const info = live ? agent.runInfo(last.claudeSessionId) : null;
    return {
      threadId,
      workspaceId: last.workspaceId,
      turns: items.map((x) => turnView(x, x.changed !== null && checkpoints.has(x.workspaceId, x.id))),
      liveId: last.id,
      events: events.events(eventId(last.id), afterEventId, 500),
      pending: live ? approvals.pending(last.id) : [], // 사용자 확인을 기다리는 도구 실행
      ...(info === null ? {} : { running: { model: info.model, effort: info.effort, startedAt: info.startedAt } }),
    };
  }
}

/** 대화 목록 한 줄의 응답 모양(Java `ThreadRow` 와 같은 이름 — 시각은 ISO 글). */
function threadRowView(r: ThreadRow): WorkspaceThreadRow {
  return {
    workspaceId: r.workspaceId,
    workspace: r.workspace,
    id: r.id,
    turns: r.turns,
    title: r.title,
    state: r.state,
    updatedAt: r.updatedAt.toISOString(),
  };
}
