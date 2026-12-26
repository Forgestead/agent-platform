import { defaultSpawn, type SpawnFn } from '@forgestead/agent-core/claude/child.ts';
import { findClaude } from '@forgestead/agent-core/claude/locator.ts';
import { DEFAULT_TIMING, type RunnerDeps, type Timing } from '@forgestead/agent-core/claude/runner.ts';
import { defaultQuery, type QueryFn, type SilentDeps } from '@forgestead/agent-core/claude/silent-session.ts';
import type { EnvMap } from '@forgestead/agent-core/config/env.ts';
import { CallStats } from '@forgestead/agent-core/platform/port-health.ts';
import { parseReset } from '@forgestead/agent-core/usage/limit-text.ts';

import type { AgentConfig } from '../../config/config.ts';
import type { AgentSettings } from '../../setting/agent-settings.ts';
import type { UsageSink } from '../../usage/usage-log.ts';
import type { RunInfo, Stage } from '../coding-agent.ts';
import { LiveInput } from './live-input.ts';
import type { LimitSignal } from './review.ts';
import { ReviewSupport } from './review-support.ts';
import { SdkRun } from './sdk-run.ts';
import { forgesteadReads } from './tools.ts';

/** 이슈 에이전트·질의 세션의 빈 gh 설정 폴더 이름 접두어(자격 차단). */
export const GH_CONFIG_PREFIX = 'dev-agent-gh-';

/** 실을 사용자 정의 MCP 서버(MCP 기능을 옮길 때 채운다). */
export interface McpSelection {
  /** 서버 이름 → 설정(stdio·http·sse). 비밀값은 `${ENV}` 자리표시자로 두고 값은 `env` 로만 준다. */
  readonly servers: Readonly<Record<string, unknown>>;
  /** 허용 목록에 넣을 도구 이름(`mcp__서버__도구` 또는 `mcp__서버`). */
  readonly tools: readonly string[];
  /** 자식 환경에 넣을 값. */
  readonly env: Readonly<Record<string, string>>;
  /** 시스템 프롬프트에 붙일 안내. */
  readonly usageHint: string;
}

export interface ClaudeAgentDeps {
  readonly config: AgentConfig;
  readonly settings: AgentSettings;
  readonly usage: UsageSink;
  /** 화면 포트(세션 환경의 `DEV_AGENT_PORT`). */
  readonly port: number;
  /** 단계에 맞는 스킬 안내(스킬 기능을 옮길 때 붙인다). */
  readonly skillNote?: (stageKey: string, extraNames: readonly string[], cwd: string) => string | Promise<string>;
  /** 실을 MCP 서버. `picked` 가 null 이면 에이전트 설정대로, 목록이면 그 서버만(MCP 기능을 옮길 때 붙인다). */
  readonly mcpFor?: (picked: readonly string[] | null) => McpSelection | null;
  /** 플랫폼 스킬 파일 폴더(절대 경로). 스킬 안내가 긴 본문을 이 폴더의 파일로 읽으라고 하므로 PR 리뷰 밖의 세션이 읽게 연다. */
  readonly skillsDir?: string | null;
  /** 플랫폼 알림 폴더(`FORGESTEAD_RUN_DIR`). 모든 세션이 읽지 못하게 막는다(알림 파일에 토큰이 든다). */
  readonly runDir?: string | null;
  // 아래는 시험에서 바꿔 끼운다
  readonly query?: QueryFn;
  readonly spawn?: SpawnFn;
  readonly now?: () => number;
  readonly osEnv?: EnvMap;
  readonly executable?: () => string;
  readonly timing?: Partial<Timing>;
  readonly killTree?: (pid: number) => Promise<void>;
  readonly killOrphansOf?: (pid: number, startedAt: number) => Promise<unknown>;
  /** `reviewSupport()` 가 답을 기다리는 상한. */
  readonly supportTimeoutMs?: number;
}

/** 실행 한 건(대체 실행까지 포함)의 상태. */
export interface ActiveRun {
  killed: boolean;
  info: RunInfo | null;
  /** 지금 도는 프로세스를 멈춘다. 프로세스가 없을 때는 null. */
  stop: (() => void) | null;
  /** 도는 중에 말을 받는 실행의 입력(`onTold` 를 준 요청만). 받지 않거나 프로세스가 없을 때는 null. */
  live: LiveInput | null;
}

/** 엔진 부품이 함께 쓰는 의존과 메모리 상태(도는 실행, 통계, `/code-review` 확인 결과). */
export class SdkContext {
  readonly deps: ClaudeAgentDeps;
  readonly query: QueryFn;
  readonly spawn: SpawnFn;
  readonly now: () => number;
  readonly timing: Timing;
  readonly stats: CallStats;
  readonly active = new Map<string, ActiveRun>();
  cliVersion: string | null = null;
  /** `/code-review` 를 쓸 수 있다고 확인했는가 — 「있다」만 기억한다(없다·모른다는 다음에 다시 묻는다). */
  reviewSupported = false;
  supportProbe: Promise<boolean | null> | null = null;

  readonly support: ReviewSupport;
  readonly runs: SdkRun;

  constructor(deps: ClaudeAgentDeps) {
    this.deps = deps;
    this.query = deps.query ?? defaultQuery;
    this.spawn = deps.spawn ?? defaultSpawn;
    this.now = deps.now ?? Date.now;
    this.timing = { ...DEFAULT_TIMING, ...deps.timing };
    this.stats = new CallStats(this.now);
    // 알림 폴더의 금지 규칙을 만들 수 없는 설정(네트워크 경로 등)이면 첫 세션이 아니라 기동 때 알린다(경고는 한 번만)
    forgesteadReads(deps.runDir);

    this.support = new ReviewSupport(this);
    this.runs = new SdkRun(this);
  }

  /** 단계의 모델·노력(설정 탭 「에이전트」). */
  stageModel(stage: Stage): { model: string; effort: string } {
    const m = this.deps.settings.models();
    switch (stage) {
      case 'REVIEW':
        return { model: m.reviewModel, effort: m.reviewEffort };
      case 'VERIFY':
        return { model: m.verifyModel, effort: m.verifyEffort };
      case 'ANALYZE':
        return { model: m.designModel, effort: m.designEffort };
      default:
        return { model: m.devModel, effort: m.devEffort };
    }
  }

  /** 한도에 걸렸음을 적고 리셋 시각을 돌려준다(리셋 시각을 모르면 안내 글에서 읽는다). */
  noteLimit(limit: LimitSignal): Date {
    return this.deps.usage.noteLimit(limit.until ?? parseReset(limit.text, new Date(this.now())), limit.text);
  }

  /** core 실행기에 넘길 것(시험에서 바꿔 끼운 것 포함). */
  runnerDeps(): RunnerDeps {
    const d = this.deps;
    return {
      ...(d.query === undefined ? {} : { query: d.query }),
      ...(d.spawn === undefined ? {} : { spawn: d.spawn }),
      ...(d.killTree === undefined ? {} : { killTree: d.killTree }),
      ...(d.killOrphansOf === undefined ? {} : { killOrphansOf: d.killOrphansOf }),
      now: this.now,
      osEnv: this.osEnv(),
      executable: () => this.executable(),
      timing: this.timing,
      ghConfigPrefix: GH_CONFIG_PREFIX,
    };
  }

  /** 입력 없이 한 가지만 묻는 세션(core `askSilently`)에 넘길 것. */
  silentDeps(): SilentDeps {
    const { killTree } = this.deps;
    return {
      executable: () => this.executable(),
      ghConfigPrefix: GH_CONFIG_PREFIX,
      port: this.deps.port,
      query: this.query,
      spawn: this.spawn,
      osEnv: this.osEnv(),
      stopGraceMs: this.timing.stopGraceMs,
      ...(killTree === undefined ? {} : { killTree }),
    };
  }

  osEnv(): EnvMap {
    return this.deps.osEnv ?? process.env;
  }

  executable(): string {
    return this.deps.executable?.() ?? this.deps.config.exeCommand ?? findClaude(this.deps.config.cliCommand);
  }
}
