import { tmpdir } from 'node:os';

import { type Options, query as sdkQuery, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

import type { EnvMap } from '../config/env.ts';
import { cleanEnv } from '../platform/child-env.ts';
import { emptyGhConfigDir } from '../platform/credential-block.ts';
import { deadline } from '../platform/deadline.ts';
import { killTree } from '../platform/process-tree.ts';
import { type ChildState, defaultSpawn, newChildState, type SpawnFn, track } from './child.ts';
import { sessionEnv } from './session-env.ts';

/** SDK `query` 중 입력 없는 세션이 쓰는 부분. */
export interface QueryHandle extends AsyncIterable<unknown> {
  interrupt?: () => Promise<unknown>;
  /** 이 세션에서 쓸 수 있는 슬래시 명령(dev 의 리뷰 확인이 묻는다). `builtin` 은 Claude Code 자신의 명령일 때만 true. */
  supportedCommands?: () => Promise<readonly { readonly name: string; readonly builtin?: boolean }[]>;
  /**
   * `/usage` 의 값(`plan-limits.ts` 가 묻는다). SDK 가 아직 시험 중이라고 밝힌 이름이라, SDK 를 올릴 때 이름과 답의 모양을 다시 본다.
   * 없어지면 구독 사용률만 앞 방식(실행이 받은 값, 추정치)으로 돌아간다.
   */
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (opts: { readonly skipBehaviors: boolean }) => Promise<unknown>;
}

/** `prompt` 가 글이면 그 한 번의 실행, 스트림이면 입력을 기다리는 세션({@link askSilently} 는 아무것도 보내지 않는 스트림). */
export type QueryFn = (params: { prompt: string | AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;
/** 시험에서 바꿔 끼우지 않을 때 쓰는 SDK 의 `query`. */
export const defaultQuery = sdkQuery as QueryFn;

/** 세션마다 다른 옵션. 폴더, 실행 파일, 환경, 끊기는 {@link askSilently} 가 정한다. */
export type SilentOptions = Omit<
  Options,
  'cwd' | 'pathToClaudeCodeExecutable' | 'env' | 'abortController' | 'spawnClaudeCodeProcess' | 'strictMcpConfig'
>;

/** 세션을 띄우는 데 드는 것. `executable` 과 `ghConfigPrefix` 밖은 없으면 실제 것을 쓴다(시험이 바꾼다). */
export interface SilentDeps {
  /** Claude Code 실행 파일 */
  readonly executable: () => string;
  /** 자격 차단에 쓰는 빈 gh 설정 폴더의 이름 접두어 */
  readonly ghConfigPrefix: string;
  /** 화면 포트. 없으면 세션 환경에 넣지 않는다. */
  readonly port?: number | null;
  readonly query?: QueryFn;
  readonly spawn?: SpawnFn;
  readonly osEnv?: EnvMap;
  readonly killTree?: (pid: number) => Promise<void>;
  /** 끊은 뒤 스스로 끝나기를 기다리는 시간 */
  readonly stopGraceMs?: number;
}

const STOP_GRACE_MS = 5000;

/**
 * 아무 입력도 보내지 않는 세션을 띄워 Claude Code 에게 한 가지만 묻고 끊는다. 모델을 부르지 않으므로 토큰을 쓰지 않는다
 * (실측: 1초 안에 답, assistant·result 메시지 없음). 상한이 지나면 null. 세션을 띄우지 못했거나 물음이 실패하면 던진다.
 * `ask` 는 그 물음이 없는 SDK 면 undefined 를 돌려준다(→ null).
 */
export async function askSilently<T>(
  deps: SilentDeps,
  options: SilentOptions,
  timeoutMs: number,
  ask: (handle: QueryHandle) => Promise<T> | undefined,
): Promise<T | null> {
  const limit = deadline(timeoutMs);
  const controller = new AbortController();
  const child: ChildState = newChildState();
  // 아무것도 내지 않는 입력. 끊을 때 풀어 준다
  const release = Promise.withResolvers<void>();
  const silent = (async function* (): AsyncGenerator<never> {
    await release.promise;
  })();
  let drained: Promise<void> = Promise.resolve();
  try {
    const handle = (deps.query ?? defaultQuery)({
      prompt: silent,
      options: {
        ...options,
        cwd: tmpdir(),
        pathToClaudeCodeExecutable: deps.executable(),
        env: sessionEnv(cleanEnv(deps.osEnv ?? process.env), {
          port: deps.port ?? null,
          teams: false,
          timeoutMs: 0,
          blockCredentials: emptyGhConfigDir(deps.ghConfigPrefix),
        }),
        abortController: controller,
        spawnClaudeCodeProcess: (spawnOptions) => track(child, Date.now(), (deps.spawn ?? defaultSpawn)(spawnOptions)),
        strictMcpConfig: true,
      },
    });
    // 메시지를 읽어 주지 않으면 SDK 가 답을 내지 못한다. 끊으면 스트림이 예외로 끝난다(`Operation aborted`). 그 예외는 삼킨다
    drained = (async () => {
      try {
        for await (const _ of handle) {
          // 입력을 보내지 않으니 init 말고는 올 것이 없다
        }
      } catch {
        // 끊겨서 끝난 것
      }
    })();
    const answer = ask(handle);
    if (answer === undefined) {
      return null;
    }
    const expired = new Promise<null>((resolve) => limit.signal.addEventListener('abort', () => resolve(null)));
    return await Promise.race([answer, expired]);
  } finally {
    limit.clear();
    release.resolve();
    controller.abort();
    const gave = Promise.withResolvers<void>();
    const timer = setTimeout(() => gave.resolve(), deps.stopGraceMs ?? STOP_GRACE_MS);
    await Promise.race([drained, gave.promise]);
    clearTimeout(timer);
    if (child.pid !== undefined && !child.exited) {
      await (deps.killTree ?? killTree)(child.pid);
    }
  }
}
