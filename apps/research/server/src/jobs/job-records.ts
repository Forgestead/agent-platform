import { isAbsolute, relative, sep } from 'node:path';

import type { JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';

import { RESEARCH_SERVER } from '../tools/research-tools.ts';

const PREFIX = `mcp__${RESEARCH_SERVER}__`;

/** 파일을 쓰는 내장 도구(`Edit(경로)` 규칙이 다스리는 것). */
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * 작업이 남긴 기록 수: 맞춤 도구 TOOL 이벤트 중 같은 도구 id 의 오류 결과(TOOL_RESULT 가 `⚠` 로 시작)가 없는 것.
 * 실행기는 오류가 아닌 맞춤 도구 결과에는 이벤트를 내지 않는다(core `claude/stream.ts`).
 */
export function recordCounts(events: readonly JobEventRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const call of succeededCalls(events)) {
    if (call.name.startsWith(PREFIX)) {
      const tool = call.name.slice(PREFIX.length);
      counts[tool] = (counts[tool] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * 작업이 고친 파일: 쓰기 도구(Edit, Write 등) TOOL 이벤트 중 오류 결과가 없는 것의 `file_path` 를 작업 폴더(`root`) 기준
 * 상대 경로(`/` 로 이음)로, 처음 고친 차례대로 한 번씩. 실행기는 성공한 쓰기 도구 결과에도 이벤트를 내지 않아(Bash 와 서브
 * 에이전트만 알린다) 거부되거나 실패한 호출만 `⚠` 결과로 걸러진다. 폴더 밖을 가리키는 경로는 뺀다.
 */
export function editedFiles(events: readonly JobEventRow[], root: string): string[] {
  const out: string[] = [];
  for (const call of succeededCalls(events)) {
    if (!FILE_WRITE_TOOLS.has(call.name) || call.filePath === null) {
      continue;
    }
    const rel = relative(root, isAbsolute(call.filePath) ? call.filePath : `${root}${sep}${call.filePath}`);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      continue;
    }
    const path = rel.split(sep).join('/');
    if (!out.includes(path)) {
      out.push(path);
    }
  }
  return out;
}

interface ToolCall {
  readonly name: string;
  readonly filePath: string | null;
}

/** 오류 결과가 없는 도구 호출(TOOL 이벤트의 상세 JSON 에서 이름과 `file_path`). */
function succeededCalls(events: readonly JobEventRow[]): ToolCall[] {
  const failed = new Set(
    events.filter((e) => e.kind === 'TOOL_RESULT' && e.toolUseId !== null && e.message.startsWith('⚠')).map((e) => e.toolUseId),
  );
  const calls: ToolCall[] = [];
  for (const e of events) {
    if (e.kind !== 'TOOL' || e.detail === null || (e.toolUseId !== null && failed.has(e.toolUseId))) {
      continue;
    }
    const call = toolCall(e.detail);
    if (call !== null) {
      calls.push(call);
    }
  }
  return calls;
}

function toolCall(detail: string): ToolCall | null {
  try {
    const parsed = JSON.parse(detail) as { name?: unknown; input?: { file_path?: unknown } };
    if (typeof parsed.name !== 'string') {
      return null;
    }
    // 입력이 길어 줄였으면(core tool-detail) 짧은 칸인 file_path 는 그대로 남는다. 입력을 뺀 꼴이면 경로를 모른다
    const filePath = typeof parsed.input?.file_path === 'string' && parsed.input.file_path !== '' ? parsed.input.file_path : null;
    return { name: parsed.name, filePath };
  } catch {
    return null;
  }
}
