/**
 * smoke 의 경로 규칙, 샌드박스 단계가 함께 쓰는 탐침 도구: 실제 Claude 를 한 번 돌려 도구 호출과 거부를 모으고,
 * `EXP_RUN` 탐침에 제품처럼 그 탐침만의 임시 폴더를 준다.
 */
import { type ClaudeRunRequest, runClaude } from '@forgestead/agent-core/claude/runner.ts';

import type { AppServices } from '../src/boot/services.ts';
import { makeRunTempDir, removeRunTempDir } from '../src/jobs/run-temp.ts';

/** 도구 호출 하나와 거부(오류) 여부, 결과 글. */
export interface Call {
  readonly name: string;
  readonly input: string;
  denied: boolean;
  output: string;
}

export interface Probe {
  readonly calls: readonly Call[];
  readonly text: string;
  readonly cost: number;
}

/** 경로 규칙 단계가 쓰는 것(smoke 본문이 넘긴다). */
export interface RulesContext {
  readonly s: AppServices;
  readonly root: string;
  readonly base: string;
  readonly model: string;
  readonly projectId: number;
  readonly baseline: boolean;
  check(ok: boolean, what: string): void;
  note(text: string): void;
  addCost(usd: number): void;
}

export async function probeRun(request: ClaudeRunRequest): Promise<Probe> {
  const calls = new Map<string, Call>();
  const run = await runClaude({
    ...request,
    onActivity: (kind, message, detail, meta) => {
      console.log(`  · ${kind} ${message.slice(0, 140)}`);
      const id = meta?.toolUseId;
      if (id === undefined) {
        return;
      }
      if (kind === 'TOOL' && detail !== null) {
        const d = JSON.parse(detail) as { readonly name?: string; readonly input?: unknown; readonly inputPreview?: string };
        calls.set(id, { name: d.name ?? '', input: JSON.stringify(d.input ?? d.inputPreview ?? ''), denied: false, output: '' });
      } else if (kind === 'TOOL_RESULT') {
        const c = calls.get(id);
        if (c !== undefined) {
          c.output += `${message}\n${detail ?? ''}`;
          c.denied ||= message.startsWith('⚠');
        }
      }
    },
  });
  return { calls: [...calls.values()], text: run.text, cost: run.usage.costUsd ?? 0 };
}

/** 제품 처리기처럼 `EXP_RUN` 탐침 한 번에만 쓰는 임시 폴더(`run-temp.ts`)를 주고, 끝나면 지운다. */
export async function withRunTemp<T>(fn: (tempDir: string) => Promise<T>): Promise<T> {
  const tempDir = makeRunTempDir();
  try {
    return await fn(tempDir);
  } finally {
    removeRunTempDir(tempDir);
  }
}
