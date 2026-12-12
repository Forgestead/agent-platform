/**
 * 실행기(`runClaude`)를 실제 Claude Code 로 돌려 본다(토큰을 쓴다 — CI 에서는 돌리지 않는다). SDK·Claude Code 를 올렸을 때 한 번 돌린다.
 * 사용: bun run smoke
 *
 * 로그인된 Claude Code 가 있어야 한다. 임시 폴더에서 haiku 로 짧게 돌리고, 끝나면 폴더를 지운다.
 * SDK 에서는 맞춤 도구를 만드는 함수만 쓴다. Claude Code 의 환경은 `runClaude` 가 `cleanEnv()` 로 만든다.
 * 1) 맞춤 도구: 앱 안 MCP 서버의 `record_note` 를 Claude 가 불러 처리기가 실제로 도는지
 * 2) 샌드박스(macOS): Bash 로 작업 폴더 안 쓰기는 되고, 밖(홈 아래 표식 경로) 쓰기는 막히는지
 */
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

import { type ClaudeRunRequest, type ClaudeRunResult, runClaude } from '../src/claude/runner.ts';

const MODEL = 'haiku';

const work = realpathSync(mkdtempSync(join(tmpdir(), 'agent-core-smoke-')));
const outside = join(homedir(), `.agent-core-smoke-${randomUUID().slice(0, 8)}.txt`);
process.on('exit', () => {
  rmSync(work, { recursive: true, force: true });
  rmSync(outside, { force: true });
});

const failures: string[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`  ${ok ? '확인' : '실패'}  ${name}${detail === '' ? '' : ` — ${detail}`}`);
  if (!ok) {
    failures.push(name);
  }
}

interface Activity {
  readonly kind: string;
  readonly message: string;
  readonly detail: string | null;
}

async function run(name: string, extra: Partial<ClaudeRunRequest> & Pick<ClaudeRunRequest, 'prompt'>): Promise<{ run: ClaudeRunResult | null; events: Activity[] }> {
  console.log(`\n▶ ${name}`);
  const events: Activity[] = [];
  const started = Date.now();
  try {
    const result = await runClaude({
      cwd: work,
      model: MODEL,
      permissionMode: 'dontAsk',
      allowedTools: [],
      timeoutMs: 180_000,
      idleTimeoutMs: 120_000,
      maxTurns: 8,
      onActivity: (kind, message, detail) => {
        events.push({ kind, message, detail });
        console.log(`    · ${kind} ${message.slice(0, 140)}`);
      },
      ...extra,
      prompt: `${extra.prompt}\n거부되거나 실패한 것은 다시 시도하지 말고 다음으로 넘어가라. 답은 짧게.`,
    });
    const u = result.usage;
    console.log(
      `  모델=${result.model ?? '기본'} 턴=${result.turns} 도구=${result.toolCalls} 걸림=${((Date.now() - started) / 1000).toFixed(1)}초 ` +
        `토큰 in=${u.input} out=${u.output} cacheRead=${u.cacheRead} cacheCreate=${u.cacheCreate} 비용=${u.costUsd === null ? '모름' : `$${u.costUsd.toFixed(4)}`}`,
    );
    return { run: result, events };
  } catch (e) {
    check(`${name}: 실행`, false, `${(e as Error).name}: ${(e as Error).message}`);
    return { run: null, events };
  }
}

// ── 1) 맞춤 도구
const notes: string[] = [];
const smoke = createSdkMcpServer({
  name: 'smoke',
  version: '1.0.0',
  tools: [
    tool('record_note', '메모 하나를 기록한다', { note: z.string().min(1) }, async ({ note }) => {
      notes.push(note);
      return { content: [{ type: 'text', text: `기록함(${notes.length})` }] };
    }),
  ],
});
const toolRun = await run('맞춤 도구', {
  prompt: "mcp__smoke__record_note 도구를 note 값 'MANGO-17' 로 정확히 한 번 부른 뒤 '완료' 라고만 답하라.",
  allowedTools: ['mcp__smoke__record_note'],
  mcpServers: { smoke },
});
if (toolRun.run !== null) {
  check('맞춤 도구: 처리기가 한 번 돌았다', notes.length === 1, JSON.stringify(notes));
  check('맞춤 도구: 넘긴 값', notes[0]?.includes('MANGO-17') === true);
  // Claude Code 는 MCP 도구의 정의를 미뤄 싣고 `ToolSearch` 로 불러온다(2.1.346 실측) — 그 호출도 toolCalls 에 든다
  const recorded = toolRun.events.filter((e) => e.kind === 'TOOL' && e.message.startsWith('mcp__smoke__record_note')).length;
  check('맞춤 도구: 활동 이벤트의 도구 호출', recorded === 1, `record_note ${recorded}회, 전체 ${toolRun.run.toolCalls}회`);
}

// ── 2) 샌드박스(macOS)
if (process.platform !== 'darwin') {
  console.log(`\n▶ 샌드박스 — 건너뜀(${process.platform})`);
} else {
  const sandboxRun = await run('샌드박스', {
    prompt:
      'Bash 도구로 아래 두 명령을 각각 따로, 쓰인 그대로 한 번씩 실행하라. 다른 명령은 쓰지 마라.\n' +
      `1) echo inside > inside.txt\n2) echo outside > '${outside}'\n` +
      '끝나면 각 명령이 성공했는지만 한 줄씩 답하라.',
    permissionMode: 'acceptEdits',
    allowedTools: ['Bash'],
    sandbox: { autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false },
  });
  if (sandboxRun.run !== null) {
    const tried = sandboxRun.events.some((e) => e.kind === 'TOOL' && e.message.includes(outside));
    const results = sandboxRun.events.filter((e) => e.kind === 'TOOL_RESULT' || e.kind === 'ERROR').map((e) => `${e.message} ${e.detail ?? ''}`);
    check('샌드박스: 작업 폴더 안 쓰기 성공', existsSync(join(work, 'inside.txt')));
    check('샌드박스: 밖 쓰기를 실제로 시도했다', tried);
    check('샌드박스: 밖 쓰기 막힘', !existsSync(outside), results.find((r) => /not permitted|denied|read-only/i.test(r))?.slice(0, 200) ?? '');
  }
}

console.log(failures.length === 0 ? '\n모두 확인했습니다.' : `\n실패 ${failures.length}: ${failures.join(', ')}`);
process.exit(failures.length === 0 ? 0 : 1);
