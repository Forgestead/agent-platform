import { isSessionMissing } from './types.ts';

/** 새 세션으로 다시 시작할 때 작업 활동에 남기는 글. */
export const SESSION_RESTARTED = '이어 쓸 세션이 없어 새 세션으로 시작합니다.';

export interface ResumeOptions {
  /** 이 신호로 중단했으면 다시 돌지 않고 그 오류를 던진다. */
  readonly signal?: AbortSignal;
  /** 새 세션으로 다시 돌기 직전에 부른다(활동에 {@link SESSION_RESTARTED} 를 남기는 데 쓴다). */
  readonly onRestart?: () => void;
}

/**
 * 세션을 이어 돌리되, 이어 쓸 세션이 없어졌으면(Claude Code 의 세션 파일 정리 등, `isSessionMissing`) 새 세션으로 한 번 더 돌린다.
 * 다른 오류, 처음부터 새 세션(`session` 이 null)인 실행, 중단은 그대로 던진다. 두 번째 실행의 오류도 그대로 던진다.
 *
 * `run` 은 실행 한 번이다. 맞춤 도구 서버와 임시 폴더는 실행마다 새로 만들어야 하므로 `run` 안에서 만든다.
 */
export async function resumeOrRestart<T>(
  session: string | null,
  run: (session: string | null) => Promise<T>,
  options: ResumeOptions = {},
): Promise<T> {
  try {
    return await run(session);
  } catch (e) {
    if (session === null || options.signal?.aborted === true || !isSessionMissing(e)) {
      throw e;
    }
  }
  options.onRestart?.();
  return run(null);
}
