import { resultText, type StreamMessage } from '@forgestead/agent-core/claude/stream.ts';

/** 답이 오류로 표시되지 않고 글로만 오는 한도 안내(짧은 답만 본다). */
const LIMIT_TEXT = /rate limit|quota|too many requests|invalid api key/i;
const SHORT = 600;

/** 정한 MCP 서버의 연결 실패와 오류 답을 스트림에서 찾아 알린다. */
export function mcpWatch(servers: readonly string[], report: (text: string) => void): (message: StreamMessage) => void {
  const calls = new Set<string>();
  return (message) => {
    if (message.type === 'system') {
      for (const s of list(message.mcp_servers)) {
        if (servers.includes(String(s.name)) && s.status === 'failed') {
          report(`${String(s.name)} 서버에 연결하지 못했습니다`);
        }
      }
      return;
    }
    for (const block of list(Object(message.message).content)) {
      if (block.type === 'tool_use' && servers.some((s) => String(block.name).startsWith(`mcp__${s}__`))) {
        calls.add(String(block.id));
      } else if (block.type === 'tool_result' && calls.delete(String(block.tool_use_id))) {
        const text = resultText(block.content);
        if (block.is_error === true || (text.length < SHORT && LIMIT_TEXT.test(text))) {
          report(text);
        }
      }
    }
  };
}

const list = (v: unknown): Record<string, unknown>[] =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null) : [];
