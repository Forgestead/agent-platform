import { tmpdir } from 'node:os';

import { type Options, query as sdkQuery, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { type ChildState, newChildState, track } from '@forgestead/agent-core/claude/child.ts';
import { sessionEnv } from '@forgestead/agent-core/claude/session-env.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { emptyGhConfigDir } from '@forgestead/agent-core/platform/credential-block.ts';
import { deadline } from '@forgestead/agent-core/platform/deadline.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';

import type { SdkContext } from './sdk-context.ts';
import { disallowedTools, permissionMode, REVIEW_TOOLS } from './tools.ts';

/** 이슈 에이전트·질의 세션의 빈 gh 설정 폴더 이름 접두어(자격 차단). */
export const GH_CONFIG_PREFIX = 'dev-agent-gh-';

/** SDK `query` 중 엔진이 쓰는 부분. */
export interface QueryHandle extends AsyncIterable<unknown> {
  interrupt?: () => Promise<unknown>;
  /** 이 세션에서 쓸 수 있는 슬래시 명령(`reviewSupport` 가 묻는다). `builtin` 은 Claude Code 자신의 명령일 때만 true. */
  supportedCommands?: () => Promise<readonly { readonly name: string; readonly builtin?: boolean }[]>;
}

/** `prompt` 가 글이면 그 한 번의 실행, 스트림이면 입력을 기다리는 세션(`reviewSupport` 는 아무것도 보내지 않는 스트림, 도는 중에 말을 받는 실행은 `LiveInput`). */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;
/** 시험에서 바꿔 끼우지 않을 때 쓰는 SDK 의 `query`. */
export const defaultQuery = sdkQuery as QueryFn;

/** `/code-review` 가 있는지 묻는 상한(실측: 0.4초에 답한다). 넘으면 모르는 것으로 본다. */
const SUPPORT_TIMEOUT_MS = 15_000;

/** Claude Code 의 내장 리뷰 명령. */
export const REVIEW_COMMAND = 'code-review';

/** 이 PC 의 Claude Code 에 `/code-review` 가 있는지 확인하고, 리뷰 세션을 격리한다. */
export class ReviewSupport {
  readonly #c: SdkContext;

  constructor(c: SdkContext) {
    this.#c = c;
  }

  /**
   * `/code-review`(Claude Code 자신의 명령)를 쓸 수 있는가. 토큰을 쓰지 않는다: 아무 입력도 보내지 않는 세션을 띄워 명령 목록만 묻고 끊는다
   * (실측: 0.4초에 답, assistant·result 메시지 없음). **「있다」만 기억한다**: 「없다」를 기억하면 Claude Code 를 올린 뒤에도(스스로도 자주
   * 올라간다) 플랫폼을 다시 띄울 때까지 내장 리뷰어만 돈다 — 없다·모른다(Claude Code 를 못 띄움·상한)는 다음에 다시 묻는다(리뷰·설치 점검이
   * 드물게 부르니 1초 안팎의 비용은 받아들인다). 기억한 「있다」 뒤에 명령이 사라진 경우는 리뷰가 init 을 보고 내장 리뷰어로 대신한다.
   * 같은 때 들어온 물음은 하나로 합친다.
   */
  async reviewSupport(): Promise<boolean | null> {
    if (this.#c.reviewSupported) {
      return true;
    }
    this.#c.supportProbe ??= this.#probeSupport().finally(() => {
      this.#c.supportProbe = null;
    });
    const answer = await this.#c.supportProbe;
    if (answer === true) {
      this.#c.reviewSupported = true;
    }
    return answer;
  }

  async #probeSupport(): Promise<boolean | null> {
    const limit = deadline(this.#c.deps.supportTimeoutMs ?? SUPPORT_TIMEOUT_MS);
    const controller = new AbortController();
    const child: ChildState = newChildState();
    // 아무것도 내지 않는 입력 — 끊을 때 풀어 준다
    const release = Promise.withResolvers<void>();
    const silent = (async function* (): AsyncGenerator<never> {
      await release.promise;
    })();
    let drained: Promise<void> = Promise.resolve();
    try {
      // 리뷰 세션과 같은 옵션·환경으로 묻는다(다른 설정으로 물으면 답이 달라질 수 있다 — 슬래시 명령을 끄면 명령이 없다)
      const options: Options = {
        ...this.#reviewIsolation(true),
        cwd: tmpdir(),
        pathToClaudeCodeExecutable: this.#c.executable(),
        env: sessionEnv(cleanEnv(this.#c.deps.osEnv ?? process.env), {
          port: this.#c.deps.port,
          teams: false,
          timeoutMs: 0,
          blockCredentials: emptyGhConfigDir(GH_CONFIG_PREFIX),
        }),
        abortController: controller,
        spawnClaudeCodeProcess: (spawnOptions) => track(child, Date.now(), this.#c.spawn(spawnOptions)),
        strictMcpConfig: true,
        disallowedTools: disallowedTools('REVIEW', false, false, false, { runDir: this.#c.deps.runDir }),
        allowedTools: [...REVIEW_TOOLS],
        permissionMode: permissionMode(null, 'REVIEW', false),
      };
      const handle = this.#c.query({ prompt: silent, options });
      // 메시지를 읽어 주지 않으면 SDK 가 답을 내지 못한다. 끊으면 스트림이 예외로 끝난다(`Operation aborted`) — 삼킨다
      drained = (async () => {
        try {
          for await (const _ of handle) {
            // 입력을 보내지 않으니 init 말고는 올 것이 없다
          }
        } catch {
          // 끊겨서 끝난 것
        }
      })();
      const ask = handle.supportedCommands?.bind(handle);
      if (ask === undefined) {
        return null;
      }
      const expired = new Promise<null>((resolve) => limit.signal.addEventListener('abort', () => resolve(null)));
      const commands = await Promise.race([ask(), expired]);
      return commands === null ? null : commands.some((c) => c.name === REVIEW_COMMAND && c.builtin === true);
    } catch (e) {
      log.warn(`claude(agent) /code-review 확인 실패: ${e instanceof Error ? e.name : typeof e}`);
      return null;
    } finally {
      limit.clear();
      release.resolve();
      controller.abort();
      const gave = Promise.withResolvers<void>();
      const timer = setTimeout(() => gave.resolve(), this.#c.timing.stopGraceMs);
      await Promise.race([drained, gave.promise]);
      clearTimeout(timer);
      if (child.pid !== undefined && !child.exited) {
        await (this.#c.deps.killTree ?? killTree)(child.pid);
      }
    }
  }

  /**
   * PR 리뷰 세션을 사용자·프로젝트 설정에서 떼어 놓는 SDK 옵션(다른 단계와 다른 것만). Claude Code 2.1.337 실측:
   * - `settingSources: []` — 사용자·프로젝트의 settings.json(훅·allow 규칙·플러그인 스킬)과 CLAUDE.md 를 싣지 않는다. `['user']` 만 줘도
   *   사용자 설정의 allow 규칙이 `dontAsk` 에서 통해 허용 목록에 없는 `git add -A` 가 돌았다. `[]` 여도 구독 로그인과 내장 명령은 그대로다.
   * - `autoMemoryEnabled: false` — 자동 메모리(작업트리는 기준 저장소의 메모리 폴더를 함께 쓴다)를 읽지도 쓰지도 않는다.
   * - `/code-review` 를 부르는 차례만 슬래시 명령을 켠다: `--disable-slash-commands` 가 있으면 `Skill` 도구가 없다. `skills` 로 그 스킬 하나만 연다.
   */
  #reviewIsolation(skill: boolean): Partial<Options> {
    return {
      settingSources: [],
      settings: { autoMemoryEnabled: false },
      ...(skill ? { skills: [REVIEW_COMMAND] } : { extraArgs: { 'disable-slash-commands': null } }),
    };
  }
}
