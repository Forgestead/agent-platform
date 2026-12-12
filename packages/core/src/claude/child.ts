import type { SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk';
import { spawn as nodeSpawn } from 'node:child_process';

import { AgentError, type AgentErrorOptions } from './types.ts';

/**
 * 실행기가 띄운 Claude Code 자식 프로세스의 추적(dev `sdk-agent.ts` 의 `#track`·`defaultSpawn`·`failure`·`exitOf` 를 옮긴 것).
 * 자식의 환경은 SDK 가 `options.env` 로 넘긴다 — 실행기가 `cleanEnv` 로 만든 값이다.
 */

/** SDK 가 자식을 띄울 때 부르는 함수(시험에서 바꿔 끼운다). */
export type SpawnFn = (options: SpawnOptions) => SpawnedProcess & { readonly pid?: number; readonly stderr?: NodeJS.ReadableStream | null };

/** stderr 를 남겨 두는 길이(끝부분). */
const STDERR_KEEP = 16_000;

export interface ChildState {
  pid: number | undefined;
  spawned: boolean;
  /** 띄운 시각(실제 시계 — OS 가 적는 프로세스 생성 시각과 견준다). */
  spawnedAt: number;
  stderr: string;
  exited: boolean;
  exitCode: number | null;
  signal: string | null;
  onExit: (() => void) | null;
}

export function newChildState(): ChildState {
  return { pid: undefined, spawned: false, spawnedAt: 0, stderr: '', exited: false, exitCode: null, signal: null, onExit: null };
}

/** 띄운 자식의 pid·stderr·종료를 적는다. */
export function track(state: ChildState, spawnedAt: number, child: ReturnType<SpawnFn>): SpawnedProcess {
  state.spawned = true;
  state.spawnedAt = spawnedAt;
  state.pid = child.pid;
  child.stderr?.on('data', (chunk: unknown) => {
    const text = `${state.stderr}${String(chunk)}`;
    state.stderr = text.length > STDERR_KEEP ? text.slice(-STDERR_KEEP) : text;
  });
  child.on('exit', (code, signal) => {
    state.exited = true;
    state.exitCode = code;
    state.signal = signal;
    state.onExit?.();
  });
  // 띄우지 못했을 때(실행 파일 없음 등)의 오류는 SDK 가 스트림의 예외로 알린다. 받는 곳이 없으면 프로세스가 죽는다
  child.on('error', () => undefined);
  return child;
}

export function defaultSpawn(options: SpawnOptions): ReturnType<SpawnFn> {
  const child = nodeSpawn(options.command, options.args, {
    cwd: options.cwd,
    env: options.env,
    signal: options.signal,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stderr.setEncoding('utf8');
  return child;
}

/**
 * 결과 없이 끝난 실행의 오류. 글의 틀(`claude(agent) 실패 (exit=N): <stderr> / 마지막 출력: …`)은 부르는 쪽이 본다.
 */
export function failure(child: ChildState, streamError: unknown, lastMessage: string, resultErrors = '', options: AgentErrorOptions = {}): AgentError {
  const reason = streamError instanceof Error ? streamError.message : streamError == null ? '' : String(streamError);
  if (child.pid === undefined) {
    return new AgentError(`claude(agent) 실행 실패: ${reason || 'Claude Code 를 띄우지 못했습니다.'}`, options);
  }
  const stderr = child.stderr.trim();
  // result 가 알려 준 오류가 먼저다. stderr 가 같은 글을 담고 있으면 한 번만 싣는다
  const detail = resultErrors === '' ? stderr || reason : stderr === '' || stderr.includes(resultErrors) ? resultErrors : `${resultErrors} / ${stderr}`;
  const last = abbreviate(lastMessage, 400);
  if (child.exitCode === 0) {
    return new AgentError(`claude(agent) result 이벤트 없음: ${abbreviate(detail, 400)} / 마지막 출력: ${last}`, options);
  }
  const exit = child.exitCode ?? child.signal ?? '알 수 없음';
  return new AgentError(`claude(agent) 실패 (exit=${exit}): ${abbreviate(detail, 800)} / 마지막 출력: ${last}`, options);
}

/** 프로세스가 끝나기를 잠깐 기다린다(띄운 적이 없거나 이미 끝났으면 바로). */
export function exitOf(child: ChildState, waitMs: number): Promise<void> {
  if (!child.spawned || child.pid === undefined || child.exited) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, waitMs);
    child.onExit = () => {
      clearTimeout(timer);
      resolve();
    };
  });
}

export function abbreviate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
