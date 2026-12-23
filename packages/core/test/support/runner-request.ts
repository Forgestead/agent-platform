import type { ClaudeRunRequest } from '../../src/claude/runner.ts';

/** 실행기 시험의 기본 요청(읽기 전용, 상한 1분, 무응답 30초). */
export function request(extra: Partial<ClaudeRunRequest> = {}): ClaudeRunRequest {
  return {
    cwd: '/work/research/p1',
    prompt: '논문을 분석하세요',
    permissionMode: 'dontAsk',
    allowedTools: ['Read', 'Grep'],
    timeoutMs: 60_000,
    idleTimeoutMs: 30_000,
    ...extra,
  };
}
