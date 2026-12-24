import { isAbsolute, relative, sep } from 'node:path';

import type { JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';

import type { FileEdit } from '../api/views.ts';
import { READ_TOOLS, RESEARCH_SERVER, toolId } from '../tools/research-tools.ts';

const PREFIX = `mcp__${RESEARCH_SERVER}__`;
const READ_IDS = READ_TOOLS.map(toolId);

/** 파일을 쓰는 내장 도구(`Edit(경로)` 규칙이 다스리는 것). */
const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * 작업이 남긴 기록 수: 맞춤 도구 TOOL 이벤트 중 같은 도구 id 의 오류 결과(TOOL_RESULT 가 `⚠` 로 시작)가 없는 것.
 * 실행기는 오류가 아닌 맞춤 도구 결과에는 이벤트를 내지 않는다(core `claude/stream.ts`).
 */
export function recordCounts(events: readonly JobEventRow[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const call of succeededCalls(events)) {
    if (call.name.startsWith(PREFIX) && !READ_IDS.includes(call.name)) {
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
    const path = FILE_WRITE_TOOLS.has(call.name) ? insidePath(root, call.filePath) : null;
    if (path !== null && !out.includes(path)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * 작업이 고친 내용(대화의 「바뀐 내용」): 성공한 Edit, MultiEdit 는 바꾼 앞뒤 글 조각, Write 는 쓴 내용을 고친 차례대로.
 * 실행기가 긴 입력을 줄였으면(core tool-detail 의 `truncated`) 줄인 글 그대로 싣고 `truncated` 를 켠다. 앞뒤 글은 도구
 * 입력에서 오므로 파일 전체의 diff 가 아니라 Claude 가 바꾼 자리만이다. 셸이 고친 파일은 들지 않는다.
 */
export function fileEdits(events: readonly JobEventRow[], root: string): FileEdit[] {
  const out: FileEdit[] = [];
  for (const call of succeededCalls(events)) {
    const path = insidePath(root, call.filePath);
    if (path === null || call.input === null) {
      continue;
    }
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    if (call.name === 'Edit') {
      out.push({
        path,
        kind: 'edit',
        hunks: [{ before: str(call.input.old_string), after: str(call.input.new_string) }],
        truncated: call.truncated,
      });
    } else if (call.name === 'MultiEdit' && Array.isArray(call.input.edits)) {
      const hunks = (call.input.edits as { old_string?: unknown; new_string?: unknown }[]).map((e) => ({
        before: str(e.old_string),
        after: str(e.new_string),
      }));
      out.push({ path, kind: 'edit', hunks, truncated: call.truncated });
    } else if (call.name === 'Write') {
      out.push({ path, kind: 'write', hunks: [{ before: '', after: str(call.input.content) }], truncated: call.truncated });
    }
  }
  return out;
}

/** 쓰기 도구의 경로를 작업 폴더 기준 상대 경로(`/` 로 이음)로. 폴더 밖이거나 없으면 null. */
function insidePath(root: string, filePath: string | null): string | null {
  if (filePath === null) {
    return null;
  }
  const rel = relative(root, isAbsolute(filePath) ? filePath : `${root}${sep}${filePath}`);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  return rel.split(sep).join('/');
}

interface ToolCall {
  readonly name: string;
  readonly filePath: string | null;
  /** 도구 입력(줄였으면 줄인 꼴). 입력을 뺀 꼴이면 null. */
  readonly input: Record<string, unknown> | null;
  readonly truncated: boolean;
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
    const parsed = JSON.parse(detail) as { name?: unknown; input?: Record<string, unknown> & { file_path?: unknown }; truncated?: unknown };
    if (typeof parsed.name !== 'string') {
      return null;
    }
    // 입력이 길어 줄였으면(core tool-detail) 짧은 칸인 file_path 는 그대로 남는다. 입력을 뺀 꼴이면 경로를 모른다
    const filePath = typeof parsed.input?.file_path === 'string' && parsed.input.file_path !== '' ? parsed.input.file_path : null;
    const input = typeof parsed.input === 'object' && parsed.input !== null ? parsed.input : null;
    return { name: parsed.name, filePath, input, truncated: parsed.truncated === true };
  } catch {
    return null;
  }
}
