import { randomUUID } from 'node:crypto';

import type { SpawnFn } from '@forgestead/agent-core/claude/child.ts';
import { readPlanLimits } from '@forgestead/agent-core/claude/plan-limits.ts';
import { parseVersion, probeVersion } from '@forgestead/agent-core/claude/probe.ts';
import { FALLBACK_MODEL, isModelUnavailable, type Timing } from '@forgestead/agent-core/claude/runner.ts';
import type { StreamMessage } from '@forgestead/agent-core/claude/stream.ts';
import type { PortHealth, TestResult } from '@forgestead/agent-core/platform/port-health.ts';

import {
  AgentError,
  type CodingAgent,
  type ReviewRequest,
  type ReviewRun,
  type RunInfo,
  type RunRequest,
  type RunResult,
  UsageLimitError,
} from '../coding-agent.ts';
import type { LiveMessage } from './live-input.ts';
import { type PassRun, runReview } from './review.ts';
import { type ActiveRun, type ClaudeAgentDeps, SdkContext } from './sdk-context.ts';
import { expectedClaudeCodeVersion, PROVIDER, SDK_VERSION } from './sdk-run.ts';
import { disallowedTools } from './tools.ts';

export { FALLBACK_MODEL, isModelUnavailable };

export type { SpawnFn, Timing };

/**
 * Claude Agent SDK 로 만든 코딩 에이전트. 세션은 **사용자가 설치한 Claude Code** 를 띄워 돌린다
 * (실행 파일을 내장하지 않는다 — 내장하면 배포 파일이 456MB 가 된다). 인증은 그 Claude Code 의 것을 그대로 쓴다:
 * 구독 로그인이 기본이고, 환경에 `ANTHROPIC_API_KEY` 가 있으면 그것으로도 돈다(환경에서 지우지 않는다).
 */
export class ClaudeSdkAgent implements CodingAgent {
  readonly provider = PROVIDER;
  readonly #c: SdkContext;

  constructor(deps: ClaudeAgentDeps) {
    this.#c = new SdkContext(deps);
  }

  health(): PortHealth {
    const running = this.#c.active.size;
    const summary =
      running > 0 ? `세션 ${running}개 실행 중` : this.#c.stats.everCalled() ? '대기(최근 실행 정상)' : '대기(아직 실행 없음)';
    const health = this.#c.stats.health(PROVIDER, 'ok', summary);
    const details: Record<string, unknown> = { ...health.details, cli: this.#c.executable(), running, sdk: SDK_VERSION };
    // 이 SDK 가 짝으로 삼는 Claude Code 버전(리뷰 감지기도 그 버전의 스트림 기준이다) — 설치 점검이 실제 버전과 견준다
    const expected = expectedClaudeCodeVersion();
    if (expected !== null) {
      details.expectedCliVersion = expected;
    }
    if (this.#c.cliVersion !== null) {
      details.cliVersion = this.#c.cliVersion;
    }
    return { ...health, details };
  }

  async selfTest(): Promise<TestResult> {
    const result = await probeVersion(this.#c.executable());
    if (result.ok) {
      // 세션을 돌리기 전에도 실행 파일의 버전을 안다
      this.#c.cliVersion = parseVersion(result.message) ?? this.#c.cliVersion;
    }
    return result;
  }

  kill(sessionId: string): boolean {
    const run = this.#c.active.get(sessionId);
    if (run === undefined) {
      return false;
    }
    // 프로세스가 뜨기 전이면 표시만 해 둔다 — 실행이 시작할 때 보고 멈춘다
    run.killed = true;
    run.stop?.();
    return true;
  }

  tell(sessionId: string, message: LiveMessage): boolean {
    const run = this.#c.active.get(sessionId);
    return run !== undefined && !run.killed && run.live?.tell(message) === true;
  }

  runInfo(sessionId: string | null): RunInfo | null {
    return sessionId === null ? null : (this.#c.active.get(sessionId)?.info ?? null);
  }

  /**
   * PR 리뷰. 차례를 잇고 결과를 가리는 일은 `review.ts`(`runReview`)가 하고, 여기는 세션을 돌리는 손(`ReviewHost`)을 준다.
   * 요청의 `sessionId` 하나로 모든 차례를 묶는다 — `kill`·`runInfo` 가 지금 도는 차례에 닿는다.
   */
  async review(request: ReviewRequest): Promise<ReviewRun> {
    if (this.#c.active.has(request.sessionId)) {
      throw new AgentError('claude(agent) 실행 실패: 같은 세션의 실행이 아직 끝나지 않았습니다.');
    }
    const started = this.#c.now();
    const reviewModel = this.#c.stageModel('REVIEW');
    // 차례 사이에도 실행 중으로 보이게 처음부터 정보를 둔다(차례가 돌 때는 그 차례의 모델로 바뀐다)
    const run: ActiveRun = { killed: false, info: { ...reviewModel, stage: 'REVIEW', startedAt: started }, stop: null, live: null };
    this.#c.active.set(request.sessionId, run);
    try {
      const reviewed = await runReview(
        {
          pass: async (spec): Promise<PassRun> => {
            const messages: StreamMessage[] = [];
            const outcome = await this.#c.runs.runOnce({
              request: {
                cwd: request.cwd,
                sessionId: spec.sessionId,
                resume: false,
                prompt: spec.prompt,
                listener: request.listener ?? null,
                stage: 'REVIEW',
              },
              run,
              stage: 'REVIEW',
              resume: false,
              model: spec.model,
              effort: spec.effort,
              review: { skill: spec.skill, messages },
            });
            return { result: outcome.result, messages, modelMissing: outcome.modelMissing, limit: outcome.limit };
          },
          support: () => this.#c.support.reviewSupport(),
          models: () => reviewModel,
          fallbackModel: FALLBACK_MODEL,
          modelUnavailable: isModelUnavailable,
          noteLimit: (limit) => this.#c.noteLimit(limit),
          killed: () => run.killed,
          newId: randomUUID,
        },
        request,
      );
      this.#c.stats.ok(this.#c.now() - started);
      return reviewed;
    } catch (e) {
      // 사용자 중단과 사용량 한도는 연동의 "실패"가 아니다
      if (!run.killed && !(e instanceof UsageLimitError)) {
        this.#c.stats.error(e);
      }
      throw e;
    } finally {
      this.#c.active.delete(request.sessionId);
    }
  }

  /** 자세한 것은 `ReviewSupport.reviewSupport` 에 있다. */
  reviewSupport(): Promise<boolean | null> {
    return this.#c.support.reviewSupport();
  }

  /** 구독 사용률(`/usage`). 자세한 것은 `readPlanLimits` 에 있다. */
  planLimits(): Promise<unknown> {
    return readPlanLimits(this.#c.silentDeps(), disallowedTools('ANALYZE', false, false, false, { runDir: this.#c.deps.runDir }));
  }

  async run(request: RunRequest): Promise<RunResult> {
    if (this.#c.active.has(request.sessionId)) {
      throw new AgentError('claude(agent) 실행 실패: 같은 세션의 실행이 아직 끝나지 않았습니다.');
    }
    const run: ActiveRun = { killed: false, info: null, stop: null, live: null };
    this.#c.active.set(request.sessionId, run);
    const started = this.#c.now();
    try {
      const result = await this.#c.runs.withFallback(request, run);
      // 사용자가 끊은 실행은 성공도 실패도 아니다
      if (!run.killed) {
        if (result.error) {
          this.#c.stats.error(new AgentError(result.text.slice(0, 200)));
        } else {
          this.#c.stats.ok(this.#c.now() - started);
        }
      }
      return result;
    } catch (e) {
      // 사용자 중단과 사용량 한도는 연동의 "실패"가 아니다
      if (!run.killed && !(e instanceof UsageLimitError)) {
        this.#c.stats.error(e);
      }
      throw e;
    } finally {
      this.#c.active.delete(request.sessionId);
    }
  }
}
