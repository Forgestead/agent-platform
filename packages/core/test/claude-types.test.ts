import { describe, expect, test } from 'bun:test';

import {
  AgentError,
  AgentTimeoutError,
  inputTotal,
  isSessionMissing,
  type RunResult,
  SandboxUnavailableError,
  UsageLimitError,
} from '../src/claude/types.ts';

/** 공통 오류·결과 타입(`claude/types.ts`). 오류 글은 dev 화면·알림이 그대로 보여 주는 문구다. */
describe('오류', () => {
  test('바탕 오류: 중단 표시는 주었을 때만', () => {
    expect(new AgentError('claude(agent) 실패').aborted).toBe(false);
    const aborted = new AgentError('claude(agent) 중단', { aborted: true, cause: new Error('원인') });
    expect(aborted.aborted).toBe(true);
    expect((aborted.cause as Error).message).toBe('원인');
    expect(aborted.name).toBe('AgentError');
  });

  test('이어 쓸 세션이 없다는 오류를 알아본다', () => {
    expect(isSessionMissing(new AgentError('claude(agent) 실패 (exit=1): No conversation found with session ID: x'))).toBe(true);
    expect(isSessionMissing(new Error('No conversation found'))).toBe(false);
    expect(isSessionMissing(new AgentError('다른 실패'))).toBe(false);
  });

  test('상한 오류의 글', () => {
    expect(new AgentTimeoutError(false, 30 * 60_000, 7, 30 * 60_000).message).toBe('claude(agent) 타임아웃 (30분 상한, 도구 호출 7회 후)');
    expect(new AgentTimeoutError(true, 10 * 60_000 + 5, 2, 25 * 60_000).message).toBe(
      'claude(agent) 무응답 10분 — 멈춘 것으로 보고 중단 (도구 호출 2회, 경과 25분)',
    );
    expect(new AgentTimeoutError(true, 1, 0, 0)).toBeInstanceOf(AgentError);
  });

  test('한도 오류: 이 PC 시간대의 초기화 시각과 글 앞부분', () => {
    const until = new Date(2026, 11, 12, 14, 20, 0);
    const e = new UsageLimitError('x'.repeat(130), until, 3);
    expect(e.message).toBe(`Claude 사용량 한도 도달 (초기화 14:20, 도구 호출 3회 후): ${'x'.repeat(120)}…`);
    expect(e.until).toBe(until);
    expect(new UsageLimitError('한도', new Date(2026, 11, 12, 9, 5, 7), 0).message).toContain('초기화 09:05:07');
  });

  test('샌드박스를 쓸 수 없음', () => {
    const e = new SandboxUnavailableError('sandbox_required_unavailable');
    expect(e).toBeInstanceOf(AgentError);
    expect(e.detail).toBe('sandbox_required_unavailable');
    expect(e.message).toBe('claude(agent) 이 OS·설치에서는 샌드박스를 쓸 수 없어 실행하지 않았습니다: sandbox_required_unavailable');
  });
});

test('입력 토큰 합은 캐시 읽기·만들기를 더한다', () => {
  const r = { inputTokens: 1, cacheReadTokens: 2, cacheCreateTokens: 3 } as RunResult;
  expect(inputTotal(r)).toBe(6);
});
