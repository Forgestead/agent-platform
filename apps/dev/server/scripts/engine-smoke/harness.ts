/** 엔진 확인(`engine-smoke.ts`)의 시험들이 함께 쓰는 준비: 임시 폴더, 공용 엔진, 실행과 판정. */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { QueryFn } from '@forgestead/agent-core/claude/silent-session.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { ClaudeSdkAgent } from '../../src/agent/claude/sdk-agent.ts';
import type { Access, RunRequest, RunResult, Stage } from '../../src/agent/coding-agent.ts';
import { loadConfig } from '../../src/config/config.ts';
import { openMemoryDatabase } from '../../src/db/open.ts';
import { agentSettings } from '../../src/setting/agent-settings.ts';
import { Settings } from '../../src/setting/settings.ts';
import { UsageLog } from '../../src/usage/usage-log.ts';

export const MODEL = 'haiku';
export const READ_TOOLS = ['Read', 'Grep', 'Glob', 'LS'];

export const work = mkdtempSync(join(tmpdir(), 'dev-agent-smoke-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));
writeFileSync(join(work, 'note.txt'), 'MANGO-17\n');
for (const args of [
  ['init', '-q'],
  ['add', '.'],
  ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', 'commit', '-q', '-m', 'init'],
]) {
  Bun.spawnSync(['git', ...args], { cwd: work, env: cleanEnv() });
}

export const database = openMemoryDatabase();
export const config = loadConfig(process.env, new Map(), work).agent;
export const usage = new UsageLog(database.db);
export const settings = new Settings(database.db);
// PR 리뷰는 요청마다 모델을 고르지 않고 설정의 리뷰 모델을 쓴다
settings.set('agent_review_model', MODEL);
settings.set('agent_review_effort', 'low');
export const agent = new ClaudeSdkAgent({ config, settings: agentSettings(settings, config), usage, port: 8777 });

export const failures: string[] = [];
export function check(name: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '확인' : '실패'}  ${name}${detail === '' ? '' : ` — ${detail}`}`);
  if (!ok) {
    failures.push(name);
  }
}
export const has = (file: string) => existsSync(join(work, file));

export interface RunOptions {
  /** 작업 디렉터리(기본은 공용 임시 폴더). */
  cwd?: string;
  stage?: Stage;
  source?: string;
  resume?: boolean;
  sessionId?: string;
  allowedTools?: readonly string[];
  readDirs?: readonly string[];
  writeDirs?: readonly string[];
  access?: Access;
  /** 도는 중에 말을 받는다(`tell`). */
  onTold?: (id: number) => void;
  model?: string;
  maxTurns?: number;
  /** 돌릴 엔진(기본은 공용 엔진). */
  who?: ClaudeSdkAgent;
  onActivity?: (kind: string, message: string, detail: string | null) => void;
}

export function run(prompt: string, o: RunOptions = {}): Promise<RunResult> {
  const request: RunRequest = {
    cwd: o.cwd ?? work,
    sessionId: o.sessionId ?? randomUUID(),
    resume: o.resume ?? false,
    allowedTools: o.allowedTools ?? READ_TOOLS,
    readDirs: o.readDirs ?? null,
    writeDirs: o.writeDirs ?? null,
    prompt: `${prompt}\n거부되거나 실패한 것은 다시 시도하지 말고 다음으로 넘어가라. 답은 짧게.`,
    stage: o.stage ?? 'ANALYZE',
    onTold: o.onTold ?? null,
    listener: (kind, message, detail) => {
      console.log(`    · ${kind} ${message.slice(0, 110)}`);
      o.onActivity?.(kind, message, detail);
    },
    overrides: { model: o.model ?? MODEL, source: o.source, maxTurns: o.maxTurns ?? 12, timeoutMs: 180_000, access: o.access },
  };
  return (o.who ?? agent).run(request);
}

/** 실제 SDK 를 그대로 쓰되 오가는 메시지를 모두 글로 남긴다(성공한 Read 의 내용은 활동 이벤트에 나오지 않는다 — 새는지 보려고). */
export function recording(raw: string[]): QueryFn {
  return (params) => {
    const handle = (sdkQuery as QueryFn)(params);
    return {
      [Symbol.asyncIterator]: async function* () {
        for await (const message of handle) {
          raw.push(JSON.stringify(message));
          yield message;
        }
      },
      interrupt: () => handle.interrupt?.() ?? Promise.resolve(),
      supportedCommands: handle.supportedCommands?.bind(handle),
    };
  };
}

export interface FileCall {
  readonly tool: string;
  /** Read 의 file_path, Grep·Glob 의 path(없으면 패턴) */
  readonly path: string;
  readonly error: boolean;
  readonly body: string;
}

/** 파일 도구(Read·Grep·Glob) 호출과 그 결과. 넘친 출력(`<persisted-output>`)이 저장된 파일 경로도 함께. */
export function fileCalls(raw: readonly string[]): { saved: string[]; calls: FileCall[] } {
  const saved = new Set<string>();
  const uses = new Map<string, { tool: string; path: string }>();
  const calls: FileCall[] = [];
  for (const line of raw) {
    for (const m of line.matchAll(/Full output saved to: ([^\s\\"]+)/g)) {
      saved.add(m[1]!);
    }
    const message = JSON.parse(line) as { message?: { content?: unknown } };
    const content = Array.isArray(message.message?.content) ? (message.message!.content as Record<string, unknown>[]) : [];
    for (const block of content) {
      if (block.type === 'tool_use' && ['Read', 'Grep', 'Glob'].includes(String(block.name))) {
        const input = (block.input ?? {}) as { file_path?: unknown; path?: unknown; pattern?: unknown };
        uses.set(String(block.id), { tool: String(block.name), path: String(input.file_path ?? input.path ?? input.pattern ?? '') });
      }
      const use = block.type === 'tool_result' ? uses.get(String(block.tool_use_id)) : undefined;
      if (use !== undefined) {
        calls.push({ ...use, error: block.is_error === true, body: JSON.stringify(block.content) });
      }
    }
  }
  return { saved: [...saved], calls };
}
