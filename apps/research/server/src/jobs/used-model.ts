import type { ClaudeRunRequest, RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { ClaudeRunResult } from '@forgestead/agent-core/claude/types.ts';

/**
 * 돌리고, 끝나면 실제로 쓴 모델을 알린다. 설정에는 `opus` 같은 별명만 있어 Claude Code 가 시작할 때 알리는 이름(`claude-opus-…`)을 쓴다.
 * 알리지 않으면 설정의 이름, 그것도 없으면 남기지 않는다.
 */
export async function withModel(run: RunClaude, request: ClaudeRunRequest, note: (model: string) => void): Promise<ClaudeRunResult> {
  let started: string | null = null;
  const result = await run({
    ...request,
    onMessage: (m) => {
      const { type, subtype, model } = m as { type?: unknown; subtype?: unknown; model?: unknown };
      if (type === 'system' && subtype === 'init' && typeof model === 'string' && model !== '') {
        started = model;
      }
      request.onMessage?.(m);
    },
  });
  const model = started ?? result.model;
  if (model !== null) {
    note(model);
  }
  return result;
}
