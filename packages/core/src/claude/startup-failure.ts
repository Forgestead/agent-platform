import type { SandboxSettings } from '@anthropic-ai/claude-agent-sdk';

import type { RunStream, StreamMessage } from './stream.ts';

/**
 * 실행기(`runner.ts`)의 샌드박스 기본값과 시작 실패 판정(샌드박스를 쓸 수 없음, 이어 쓸 세션 없음).
 * 규칙은 `.claude/rules/claude-runner.md` 의 「샌드박스」·「실패의 모양」.
 * SDK 에서는 타입만 가져온다 — Claude Code 를 띄우는 것과 그 환경(`cleanEnv()`)은 실행기가 맡는다.
 */

/** 요청의 샌드박스: `enabled`, `failIfUnavailable` 이 비어 있으면(없음·undefined) true. 펼치기만 하면 undefined 가 기본값을 덮는다. */
export function sandboxOf(given: SandboxSettings | null | undefined): SandboxSettings | null {
  if (given == null) {
    return null;
  }
  return { ...given, enabled: given.enabled ?? true, failIfUnavailable: given.failIfUnavailable ?? true };
}

/** 시작하기 전에 끝났는가: init 메시지(Claude Code 버전)도 도구 호출도 오지 않았다. */
export function startedNothing(stream: RunStream): boolean {
  return stream.cliVersion === null && stream.toolCalls === 0;
}

/** 결과 없이 끝난 실행의 stderr 가 샌드박스를 쓸 수 없다는 것인가(시작하기 전에 끝났을 때만). */
export function sandboxFailedBeforeStart(stream: RunStream, stderr: string): boolean {
  return startedNothing(stream) && /sandbox/i.test(stderr);
}

/** 결과가 샌드박스를 쓸 수 없다는 시작 실패인가. */
export function sandboxUnavailable(raw: StreamMessage, errors: string, stream: RunStream): boolean {
  if (raw.startup_failure_reason === 'sandbox_required_unavailable') {
    return true;
  }
  // 이유가 없는 옛 형식: 시작하기 전에 끝난 0턴 오류 결과가 샌드박스를 말한다
  return raw.is_error === true && raw.num_turns === 0 && startedNothing(stream) && /sandbox/i.test(errors);
}

/** 결과가 이어 쓸 세션이 없다는 것인가. */
export function resumeTargetMissing(result: StreamMessage, stderr: string): boolean {
  // 시작 실패 결과를 켠 실행(샌드박스)은 이유로 알린다: --resume 의 세션을 찾지 못함(sdk.d.ts `SDKStartupFailureReason`)
  if (result.startup_failure_reason === 'resume_target_not_found') {
    return true;
  }
  return result.is_error === true && result.num_turns === 0 && /no conversation found/i.test(`${errorsOf(result)}\n${stderr}`);
}

/** 오류 결과의 `errors` 를 한 줄로. */
export function errorsOf(result: StreamMessage): string {
  return Array.isArray(result.errors) ? result.errors.filter((e) => typeof e === 'string').join(' / ') : '';
}
