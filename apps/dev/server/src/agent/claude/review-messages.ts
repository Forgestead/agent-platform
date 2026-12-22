import { resultText, type StreamMessage } from '@forgestead/agent-core/claude/stream.ts';

/** 리뷰 세션의 SDK 메시지에서 도구 호출, 결과, 거부를 읽는다. */

interface ToolUse {
  readonly id: string;
  readonly name: string;
  readonly input: Record<string, unknown>;
}

interface ToolAnswer {
  readonly isError: boolean;
  readonly text: string;
  /** 그 결과 메시지의 `tool_use_result`(오류면 글, 포크 실행이면 객체). */
  readonly toolUseResult: unknown;
}

export function initOf(messages: readonly StreamMessage[]): StreamMessage | null {
  return messages.find((m) => m.type === 'system' && m.subtype === 'init') ?? null;
}

export function resultOf(messages: readonly StreamMessage[]): StreamMessage | null {
  return messages.findLast((m) => m.type === 'result') ?? null;
}

/** 마지막 답(result 의 글). 없으면 null. */
export function finalText(messages: readonly StreamMessage[]): string | null {
  const result = resultOf(messages);
  return result !== null && typeof result.result === 'string' && result.result.trim() !== '' ? result.result : null;
}

/** `parent` 바로 아래의 도구 호출(null = 최상위). */
export function toolUses(messages: readonly StreamMessage[], parent: string | null): ToolUse[] {
  const out: ToolUse[] = [];
  for (const m of messages) {
    if (m.type !== 'assistant' || (m.parent_tool_use_id ?? null) !== parent) {
      continue;
    }
    for (const block of contentBlocks(m)) {
      if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
        out.push({ id: block.id, name: block.name, input: isRecord(block.input) ? block.input : {} });
      }
    }
  }
  return out;
}

/** 도구 호출 id → 결과. */
export function toolResults(messages: readonly StreamMessage[]): Map<string, ToolAnswer> {
  const out = new Map<string, ToolAnswer>();
  for (const m of messages) {
    if (m.type !== 'user') {
      continue;
    }
    for (const block of contentBlocks(m)) {
      if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
        out.set(block.tool_use_id, { isError: block.is_error === true, text: resultText(block.content), toolUseResult: m.tool_use_result });
      }
    }
  }
  return out;
}

/**
 * 세지 않는 거부: 포크가 결과를 넘기려고 부르는 `ReportFindings` 는 허용 목록 밖이라 늘 거부되고 리뷰는 글로 답한다(위 PR 리뷰의
 * 알려진 흔들림) — 리뷰가 덜 본 것이 아니므로 자동 병합 관문의 「거부 0」에서 뺀다. 그 도구의 실패는 도구 오류로도 세지 않는다
 * (리뷰는 그 도구 없이 글로 답한다 — 판정과 무관하다).
 */
const UNCOUNTED_DENIALS: ReadonlySet<string> = new Set(['ReportFindings']);

/**
 * 거부로 읽는 도구 결과 글. 실측(Claude Code 2.1.337): 권한 방식·Bash 규칙 거부는 `Permission to use Bash with command … has been
 * denied.`, `Read(~/…)` 규칙 거부는 `File is in a directory that is denied by your permission settings.` — 뒤의 것은
 * `system/permission_denied` 를 내지 않고 result 의 `permission_denials` 에만 온다. 포크 안의 규칙 거부가 바깥 result 에 오는지는
 * 재지 않았으므로 글로도 거부를 알아본다(닫힌 쪽 — OS 의 `Permission denied` 같은 실패도 거부로 센다).
 */
const DENIED_TEXT = /\bdenied\b/i;

/**
 * 권한 거부 수와 그 밖의 도구 오류 수. 거부 한 건은 여러 곳(`system/permission_denied`, 그 도구 결과의 `is_error`, result 의
 * `permission_denials`)에 나타나므로 도구 호출 id 로 한 번씩 센다 — 포크 안의 권한 방식 거부도 앞의 두 곳에 오고 바깥 result 에도
 * 실린다(고정 자료 `medium-big`). 거부 기록이 없어도 결과 글이 거부 꼴(`DENIED_TEXT`)이면 거부다.
 * 그 밖에 `is_error` 만 있는 결과는 명령이 돌았다가 실패한 것(도구 오류)이라 따로 센다: low `/code-review` 의
 * `':!__tests__'` pathspec 이 git 에서 `Unimplemented pathspec magic '_'` 로 끝나고 리뷰어가 다른 꼴로 다시 읽는 일이
 * 실제 GitHub 실측(2026-12-07)에서 나왔다 — 리뷰가 범위 diff 를 읽었는지는 `readRangeDiff` 가 따로 본다.
 * `UNCOUNTED_DENIALS` 의 도구는 어느 쪽에도 세지 않는다(이름은 어느 깊이의 호출에서든 id 로 찾는다).
 */
export function countDenials(messages: readonly StreamMessage[]): { denials: number; toolErrors: number } {
  const ids = new Set<string>();
  const names = new Map<string, string>();
  const named = (id: string, name: unknown): void => {
    if (typeof name === 'string' && !names.has(id)) {
      names.set(id, name);
    }
  };
  for (const m of messages) {
    if (m.type === 'system' && m.subtype === 'permission_denied' && typeof m.tool_use_id === 'string') {
      ids.add(m.tool_use_id);
      named(m.tool_use_id, m.tool_name);
    } else if (m.type === 'result' && Array.isArray(m.permission_denials)) {
      for (const d of m.permission_denials) {
        if (isRecord(d) && typeof d.tool_use_id === 'string') {
          ids.add(d.tool_use_id);
          named(d.tool_use_id, d.tool_name);
        }
      }
    } else if (m.type === 'assistant') {
      for (const block of contentBlocks(m)) {
        if (block.type === 'tool_use' && typeof block.id === 'string') {
          named(block.id, block.name);
        }
      }
    }
  }
  const failed: string[] = [];
  for (const [id, answer] of toolResults(messages)) {
    if (answer.isError && !ids.has(id)) {
      if (DENIED_TEXT.test(answer.text)) {
        ids.add(id);
      } else {
        failed.push(id);
      }
    }
  }
  const counted = (id: string): boolean => !UNCOUNTED_DENIALS.has(names.get(id) ?? '');
  return { denials: [...ids].filter(counted).length, toolErrors: failed.filter(counted).length };
}

function contentBlocks(m: StreamMessage): Record<string, unknown>[] {
  const content = isRecord(m.message) ? m.message.content : null;
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

export function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function short(s: string, max: number): string {
  const line = s.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}
