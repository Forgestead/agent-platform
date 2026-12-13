import type { JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';

import { RESEARCH_SERVER } from '../tools/research-tools.ts';

const PREFIX = `mcp__${RESEARCH_SERVER}__`;

/**
 * 작업이 남긴 기록 수: 맞춤 도구 TOOL 이벤트 중 같은 도구 id 의 오류 결과(TOOL_RESULT 가 `⚠` 로 시작)가 없는 것.
 * 실행기는 오류가 아닌 맞춤 도구 결과에는 이벤트를 내지 않는다(core `claude/stream.ts`).
 */
export function recordCounts(events: readonly JobEventRow[]): Record<string, number> {
  const failed = new Set(
    events.filter((e) => e.kind === 'TOOL_RESULT' && e.toolUseId !== null && e.message.startsWith('⚠')).map((e) => e.toolUseId),
  );
  const counts: Record<string, number> = {};
  for (const e of events) {
    if (e.kind !== 'TOOL' || e.detail === null || (e.toolUseId !== null && failed.has(e.toolUseId))) {
      continue;
    }
    const name = toolName(e.detail);
    if (name !== null && name.startsWith(PREFIX)) {
      const tool = name.slice(PREFIX.length);
      counts[tool] = (counts[tool] ?? 0) + 1;
    }
  }
  return counts;
}

function toolName(detail: string): string | null {
  try {
    const parsed = JSON.parse(detail) as { name?: unknown };
    return typeof parsed.name === 'string' ? parsed.name : null;
  } catch {
    return null;
  }
}
