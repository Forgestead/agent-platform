/**
 * 실행기(`runClaude`)를 실제 Claude Code 로 돌려 본다(토큰을 쓴다 — CI 에서는 돌리지 않는다). SDK·Claude Code 를 올렸을 때 한 번 돌린다.
 * 사용: bun run smoke [단계…]   (단계를 주지 않으면 전부: tool sandbox idle reuse)
 *
 * 로그인된 Claude Code 가 있어야 한다. 임시 폴더에서 haiku 로 짧게 돌리고, 끝나면 폴더를 지운다.
 * SDK 에서는 맞춤 도구를 만드는 함수와 메시지를 엿보는 `query` 만 쓴다. Claude Code 의 환경은 `runClaude` 가 `cleanEnv()` 로 만든다.
 * - tool: 앱 안 MCP 서버의 `record_note` 를 Claude 가 불러 처리기가 실제로 도는지
 * - sandbox(macOS): Bash 로 작업 폴더 안 쓰기는 되고, 밖(홈 아래 표식 경로) 쓰기는 막히는지
 * - idle: 출력 없이 75초 도는 Bash(파이썬)를 무응답 상한 45초로 돌려도 끊기지 않는지, 그동안 SDK 가 메시지를 보내는지(약 1분 30초).
 *   2.1.346 실측: 도는 동안 task_started, 약 30초마다 tool_progress, 끝날 때 task_notification 이 온다(가장 긴 사이 약 30초).
 *   단독 `sleep 75` 는 Claude Code 2.1.346 이 막는다(「Blocked: standalone sleep」, 실측) — 학습 스크립트처럼 파이썬으로 기다린다
 * - reuse: 같은 앱 안 MCP 서버 인스턴스를 두 실행에 차례로 넘기면 둘째 실행의 도구도 도는지
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSdkMcpServer, type McpSdkServerConfigWithInstance, query as sdkQuery, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';

import { type ClaudeRunRequest, type ClaudeRunResult, type QueryFn, runClaude, type RunnerDeps } from '../src/claude/runner.ts';

const MODEL = 'haiku';
const STEPS = ['tool', 'sandbox', 'idle', 'reuse'] as const;
const chosen = process.argv.slice(2);
const unknown = chosen.filter((s) => !(STEPS as readonly string[]).includes(s));
if (unknown.length > 0) {
  console.error(`모르는 단계: ${unknown.join(', ')} (가능: ${STEPS.join(', ')})`);
  process.exit(2);
}
const runs = (step: (typeof STEPS)[number]) => chosen.length === 0 || chosen.includes(step);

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
  readonly toolUseId: string | null;
}

/** SDK 가 보낸 메시지 하나(종류와 받은 시각). */
interface Seen {
  readonly at: number;
  readonly type: string;
  readonly message: Record<string, unknown>;
}

/** SDK `query` 를 감싸 받은 메시지를 시각과 함께 남긴다. */
function recordingQuery(seen: Seen[]): QueryFn {
  return (params) => {
    const handle = sdkQuery(params);
    return {
      interrupt: () => handle.interrupt(),
      async *[Symbol.asyncIterator]() {
        for await (const message of handle) {
          const m = message as Record<string, unknown>;
          const type = typeof m.subtype === 'string' ? `${String(m.type)}/${m.subtype}` : String(m.type);
          seen.push({ at: Date.now(), type, message: m });
          yield message;
        }
      },
    };
  };
}

async function run(
  name: string,
  extra: Partial<ClaudeRunRequest> & Pick<ClaudeRunRequest, 'prompt'>,
  deps: RunnerDeps = {},
): Promise<{ run: ClaudeRunResult | null; events: Activity[]; error: unknown }> {
  console.log(`\n▶ ${name}`);
  const events: Activity[] = [];
  const started = Date.now();
  try {
    const result = await runClaude(
      {
        cwd: work,
        model: MODEL,
        permissionMode: 'dontAsk',
        allowedTools: [],
        timeoutMs: 180_000,
        idleTimeoutMs: 120_000,
        maxTurns: 8,
        onActivity: (kind, message, detail, meta) => {
          events.push({ kind, message, detail, toolUseId: meta?.toolUseId ?? null });
          console.log(`    · ${kind} ${message.slice(0, 140)}`);
        },
        ...extra,
        prompt: `${extra.prompt}\n거부되거나 실패한 것은 다시 시도하지 말고 다음으로 넘어가라. 답은 짧게.`,
      },
      deps,
    );
    const u = result.usage;
    console.log(
      `  모델=${result.model ?? '기본'} 턴=${result.turns} 도구=${result.toolCalls} 걸림=${((Date.now() - started) / 1000).toFixed(1)}초 ` +
        `토큰 in=${u.input} out=${u.output} cacheRead=${u.cacheRead} cacheCreate=${u.cacheCreate} 비용=${u.costUsd === null ? '모름' : `$${u.costUsd.toFixed(4)}`}`,
    );
    return { run: result, events, error: null };
  } catch (e) {
    console.log(`  실행 오류(${((Date.now() - started) / 1000).toFixed(1)}초): ${(e as Error).name}: ${(e as Error).message}`);
    return { run: null, events, error: e };
  }
}

function notesServer(notes: string[]): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({
    name: 'smoke',
    version: '1.0.0',
    tools: [
      tool('record_note', '메모 하나를 기록한다', { note: z.string().min(1) }, async ({ note }) => {
        notes.push(note);
        return { content: [{ type: 'text', text: `기록함(${notes.length})` }] };
      }),
    ],
  });
}

const RECORD_PROMPT = (note: string) => `mcp__smoke__record_note 도구를 note 값 '${note}' 로 정확히 한 번 부른 뒤 '완료' 라고만 답하라.`;

// ── tool: 맞춤 도구
if (runs('tool')) {
  const notes: string[] = [];
  const toolRun = await run('맞춤 도구', {
    prompt: RECORD_PROMPT('MANGO-17'),
    allowedTools: ['mcp__smoke__record_note'],
    mcpServers: { smoke: notesServer(notes) },
  });
  check('맞춤 도구: 실행', toolRun.run !== null);
  if (toolRun.run !== null) {
    check('맞춤 도구: 처리기가 한 번 돌았다', notes.length === 1, JSON.stringify(notes));
    check('맞춤 도구: 넘긴 값', notes[0]?.includes('MANGO-17') === true);
    // Claude Code 는 MCP 도구의 정의를 미뤄 싣고 `ToolSearch` 로 불러온다(2.1.346 실측) — 그 호출도 toolCalls 에 든다
    const recorded = toolRun.events.filter((e) => e.kind === 'TOOL' && e.message.startsWith('mcp__smoke__record_note'));
    check('맞춤 도구: 활동 이벤트의 도구 호출', recorded.length === 1, `record_note ${recorded.length}회, 전체 ${toolRun.run.toolCalls}회`);
    const detail = recorded[0]?.detail ?? '';
    check(
      '맞춤 도구: TOOL detail 에 도구 id 와 전체 입력',
      detail.includes('"toolUseId"') && detail.includes('MANGO-17') && recorded[0]?.toolUseId !== null,
      detail.slice(0, 160),
    );
  }
}

// ── sandbox: 샌드박스(macOS)
if (runs('sandbox')) {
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
    check('샌드박스: 실행', sandboxRun.run !== null);
    if (sandboxRun.run !== null) {
      const tried = sandboxRun.events.some((e) => e.kind === 'TOOL' && e.message.includes(outside));
      const results = sandboxRun.events
        .filter((e) => e.kind === 'TOOL_RESULT' || e.kind === 'ERROR')
        .map((e) => `${e.message} ${e.detail ?? ''}`);
      check('샌드박스: 작업 폴더 안 쓰기 성공', existsSync(join(work, 'inside.txt')));
      check('샌드박스: 밖 쓰기를 실제로 시도했다', tried);
      check(
        '샌드박스: 밖 쓰기 막힘',
        !existsSync(outside),
        results.find((r) => /not permitted|denied|read-only/i.test(r))?.slice(0, 200) ?? '',
      );
    }
  }
}

// ── idle: 출력 없는 긴 Bash 와 무응답 상한
if (runs('idle')) {
  const seen: Seen[] = [];
  const idleRun = await run(
    '출력 없는 긴 Bash(무응답 상한 45초, 파이썬 75초)',
    {
      prompt: `Bash 도구로 다음 명령을 백그라운드가 아닌 보통 실행으로, 쓰인 그대로 딱 한 번 돌려라: python3 -c 'import time; time.sleep(75)'\n끝나면 "끝" 이라고만 답하라.`,
      permissionMode: 'acceptEdits',
      allowedTools: ['Bash'],
      timeoutMs: 240_000,
      idleTimeoutMs: 45_000,
      ...(process.platform === 'darwin' ? { sandbox: { autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false } } : {}),
    },
    { query: recordingQuery(seen) },
  );
  const use = seen.find((s) => s.type === 'assistant' && JSON.stringify(s.message).includes('time.sleep(75)'));
  const done =
    use === undefined
      ? undefined
      : seen.find((s) => s.at >= use.at && s.type === 'user' && JSON.stringify(s.message).includes('tool_result'));
  const during = use === undefined ? [] : seen.filter((s) => s.at > use.at && (done === undefined || s.at < done.at));
  const gaps = seen.slice(1).map((s, i) => s.at - seen[i]!.at);
  console.log(`  메시지 ${seen.length}개, 가장 긴 사이 ${Math.max(0, ...gaps)}ms`);
  console.log(`  sleep 이 도는 동안 온 메시지 ${during.length}개: ${[...new Set(during.map((s) => s.type))].join(', ') || '없음'}`);
  if (use !== undefined && done !== undefined) {
    console.log(`  tool_use 부터 tool_result 까지 ${done.at - use.at}ms`);
  }
  check('무응답: 끊기지 않고 끝났다', idleRun.run !== null, idleRun.error === null ? '' : String((idleRun.error as Error).message));
  check('무응답: 75초 명령을 실제로 기다렸다', use !== undefined && done !== undefined && done.at - use.at >= 70_000);
}

// ── reuse: 같은 앱 안 MCP 서버 인스턴스를 두 실행에
if (runs('reuse')) {
  const notes: string[] = [];
  const shared = notesServer(notes);
  const first = await run('같은 서버 인스턴스: 첫 실행', {
    prompt: RECORD_PROMPT('FIRST'),
    allowedTools: ['mcp__smoke__record_note'],
    mcpServers: { smoke: shared },
  });
  const second = await run('같은 서버 인스턴스: 둘째 실행', {
    prompt: RECORD_PROMPT('SECOND'),
    allowedTools: ['mcp__smoke__record_note'],
    mcpServers: { smoke: shared },
  });
  console.log(`  처리기 호출: ${JSON.stringify(notes)}`);
  const secondErrors = second.events.filter((e) => e.kind === 'ERROR' || e.message.startsWith('⚠')).map((e) => e.message);
  console.log(`  둘째 실행의 오류 이벤트: ${secondErrors.join(' | ') || '없음'}`);
  check('재사용: 첫 실행의 도구가 돌았다', first.run !== null && notes.includes('FIRST'));
  // 차례로 넘기면 둘째 실행에서도 돈다(2.1.346·SDK 0.3.336 실측 — 실행이 끝나면 SDK 가 연결을 닫는다). 동시에 넘기는 것은 재지 않았다
  check('재사용: 둘째 실행의 도구도 돌았다', second.run !== null && notes.includes('SECOND'));
}

console.log(failures.length === 0 ? '\n모두 확인했습니다.' : `\n실패 ${failures.length}: ${failures.join(', ')}`);
process.exit(failures.length === 0 ? 0 : 1);
