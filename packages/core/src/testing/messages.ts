/**
 * 시험용 Claude Code 스트림 메시지 만들기. 가짜 SDK(`fake-claude.ts`)의 대본과 스트림 해석 시험이 쓴다.
 * 모양은 SDK 가 내는 메시지 중 실행기가 읽는 필드만 담는다(dev `test/support/engine-harness.ts` 와 같은 값).
 */

export type Message = Record<string, unknown>;

/** 가짜 세션 id(UUID 모양). */
export const SESSION = '11111111-2222-4333-8444-555555555555';

/** 시험의 Claude Code 버전(init 메시지). */
export const CLI_VERSION = '2.1.336';

/**
 * 시험에 쓰는 한도 리셋 시각(초, 2100-01-01T00:00:00Z). 가까운 날짜로 박으면 그 날이 지난 뒤 실행기가 지난 시각을 버리고
 * 「30분 뒤」로 바꿔 시험이 깨진다(dev 에서 실측).
 */
export const RESETS_AT = 4_102_444_800;

export const init = (sessionId: string = SESSION): Message => ({
  type: 'system',
  subtype: 'init',
  session_id: sessionId,
  claude_code_version: CLI_VERSION,
});

/** 어시스턴트 글. `error` 는 `rate_limit`·`model_not_found` 같은 어시스턴트 오류. */
export const text = (t: string, error?: string): Message => ({
  type: 'assistant',
  message: { content: [{ type: 'text', text: t }] },
  ...(error ? { error } : {}),
});

export const toolUse = (id: string, name: string, input: Message): Message => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id, name, input }] },
});

export const toolResult = (id: string, content: unknown, isError = false): Message => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
});

/** 서브 에이전트 안에서 나온 메시지로 만든다(`parent_tool_use_id`). */
export const inSubagent = (message: Message, parentToolUseId = 'agent-1'): Message => ({ ...message, parent_tool_use_id: parentToolUseId });

/** 구독 한도 이벤트. `status` 는 `allowed`·`allowed_warning`·`rejected`. */
export const rate = (status: string, resetsAt?: number, extra: Message = {}): Message => ({
  type: 'rate_limit_event',
  rate_limit_info: { status, resetsAt, rateLimitType: 'five_hour', ...extra },
});

/** 성공한 result 메시지(토큰 10/20/30/40, 비용 0.01). `extra` 로 덮는다. */
export const result = (extra: Message = {}): Message => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: '끝났습니다.',
  session_id: SESSION,
  num_turns: 2,
  total_cost_usd: 0.01,
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 },
  ...extra,
});

/** 오류로 끝난 result 메시지(턴 상한 등). */
export const errorResult = (subtype: string, errors: readonly string[], extra: Message = {}): Message =>
  result({ subtype, is_error: true, result: undefined, errors: [...errors], ...extra });

export const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
