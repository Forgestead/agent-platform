import { homedir } from 'node:os';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { CodingAgent } from '../agent/coding-agent.ts';
import type { McpChoice, SkillChoice } from '../api/lists.ts';
import type { ImageAttachments } from '../attach/images.ts';
import type { WorkspaceConfig } from '../config/workspace.ts';
import type { IssueEventBus } from '../issue/event-bus.ts';
import { WorkQueue } from '../issue/work-queue.ts';
import type { Notifications } from '../notify/notifications.ts';
import type { AgentModels } from '../setting/agent-settings.ts';
import type { WorkspaceApprovals } from './approvals.ts';
import { WorkspaceCheckRuns } from './check-runs.ts';
import type { WorkspaceCheckpoints } from './checkpoints.ts';
import type { Snapshot } from './files-snapshot.ts';
import { WorkspaceFolders } from './folders.ts';
import { WorkspaceHistory } from './history.ts';
import { WorkspaceImages } from './images.ts';
import { isDirectory } from './service-shared.ts';
import type { WorkspaceStore } from './store.ts';
import { WorkspaceTurnRun } from './turn-run.ts';
import { WorkspaceTurns } from './turns.ts';
import { MODELS } from './workspace.ts';

/** 고를 수 있는 사용자 정의 MCP 서버·플랫폼 스킬(설정 탭에서 등록). 그 기능을 옮길 때 끼운다. */
export interface WorkspaceCatalog {
  mcpServers(): readonly McpChoice[];
  /** 지금 등록된 MCP 서버 이름(고른 목록이 없는 옛 행이 「전부」로 쓴다). */
  mcpNames(): readonly string[];
  skills(): readonly SkillChoice[];
}

export interface WorkspaceServiceDeps {
  readonly config: WorkspaceConfig;
  readonly store: WorkspaceStore;
  readonly agent: Pick<CodingAgent, 'run' | 'kill' | 'runInfo'>;
  readonly events: IssueEventBus;
  readonly notifications: Pick<Notifications, 'add'>;
  readonly approvals: WorkspaceApprovals;
  readonly checkpoints: WorkspaceCheckpoints;
  readonly attachments: ImageAttachments;
  readonly models: () => AgentModels;
  /** 한도 시각 글은 걸린 적이 없으면 null(`UsageLog` 와 같다). */
  readonly usage: { isLimited(): boolean; limitUntilText(): string | null };
  /** null 이면 MCP·스킬을 아직 옮기지 않았다: 고를 것이 없고, 저장할 때 기존 선택을 그대로 둔다. */
  readonly catalog?: WorkspaceCatalog | null;
  /** 사용자 홈(홈 자체를 등록하지 못하게·찾아보기의 시작). 기본 OS 의 홈. */
  readonly home?: string;
  /** 검사 명령 하나의 상한(밀리초). 기본 15분. */
  readonly checkTimeoutMs?: number;
  readonly newId?: () => string;
  readonly now?: () => number;
}

/** 작업 공간 서비스의 부품이 함께 쓰는 의존과 메모리 상태. */
export class WorkspaceContext {
  readonly d: WorkspaceServiceDeps;
  readonly queue: WorkQueue;
  readonly home: string;
  readonly newId: () => string;
  readonly now: () => number;
  /** 접수했거나 돌고 있는 차례(줄 서 있는 것도 센다 — 재시작이 대기 중인 요청을 실패로 만들지 않게). */
  readonly busy = new Set<number>();
  readonly abortRequested = new Set<number>();
  /** 실행 직전의 폴더 스냅샷. 끝날 때 비교해 바뀐 파일을 남긴다. */
  readonly snapshots = new Map<number, Snapshot>();
  /** 되돌리기 지점을 준비한 차례(사본을 맞추는 데 성공한 것만 끝날 때 떼어 둔다). */
  readonly checkpointed = new Set<number>();
  /** 확인 필요 알림을 이미 남긴 차례. */
  readonly askNotified = new Set<number>();
  /**
   * 되돌리기·지점 지우기·검사가 도는 작업 공간 → 하는 일(안내 글에 넣는다: 「파일을 되돌리는」·「되돌리기 지점을 지우는」).
   * 그동안 새 요청·다른 되돌리기·폴더 변경·해제를 받지 않는다.
   */
  readonly fileWork = new Map<number, string>();

  readonly turns: WorkspaceTurns;
  readonly run: WorkspaceTurnRun;
  readonly folders: WorkspaceFolders;
  readonly history: WorkspaceHistory;
  readonly images: WorkspaceImages;
  readonly checks: WorkspaceCheckRuns;

  constructor(deps: WorkspaceServiceDeps) {
    this.d = deps;
    this.queue = new WorkQueue(deps.config.concurrency);
    this.home = deps.home ?? homedir();
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.now = deps.now ?? Date.now;

    this.turns = new WorkspaceTurns(this);
    this.run = new WorkspaceTurnRun(this);
    this.folders = new WorkspaceFolders(this);
    this.history = new WorkspaceHistory(this);
    this.images = new WorkspaceImages(this);
    this.checks = new WorkspaceCheckRuns(this);
  }

  get enabled(): boolean {
    return this.d.config.enabled;
  }

  requireEnabled(): void {
    if (!this.enabled) {
      throw new InputError('작업 공간이 꺼져 있습니다(WORKSPACE_ENABLED=false).');
    }
  }

  /** 등록된 작업 공간의 폴더(없으면 {@link InputError}). 화면의 파일 패널이 이 루트 안만 본다. */
  root(workspaceId: number): string {
    this.requireEnabled();
    const w = this.d.store.findWorkspace(workspaceId);
    if (w === null) {
      throw new InputError(`작업 공간을 찾을 수 없습니다: #${workspaceId}`);
    }
    if (!isDirectory(w.path)) {
      throw new InputError(`폴더가 없습니다: ${w.path}`);
    }
    return w.path;
  }

  /** 빈 값이면 설정의 기본 모델(없으면 null = 에이전트 설정의 「개발」 모델). */
  normalizeModel(model: string | null | undefined): string | null {
    const m = (model ?? '').trim().toLowerCase();
    if (m === '') {
      return this.d.config.model;
    }
    if (!MODELS.includes(m)) {
      throw new InputError(`모델은 [${MODELS.join(', ')}] 중 하나여야 합니다: ${model}`);
    }
    return m;
  }
}
