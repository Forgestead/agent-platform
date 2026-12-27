import { ParamError } from '@forgestead/agent-core/http/params.ts';
import { errorResponse as coreErrorResponse } from '@forgestead/agent-core/http/respond.ts';
import type { z } from 'zod';

import { TransitionError } from '../stage/machine.ts';
import { GoogleAuthError } from '../youtube/google-oauth.ts';
import { YouTubeApiError } from '../youtube/youtube-client.ts';

/** 본문이 상한을 넘었다(413), 응답 본문, 본문 크기 거르기. core `http/respond.ts` 의 것을 다시 내보낸다(core 0.2.0). */
export { checkContentLength, errorBody, PayloadTooLargeError } from '@forgestead/agent-core/http/respond.ts';

/**
 * 오류 -> 상태 코드와 응답(core `errorResponse`: 입력 400, 없음 404, 크기 413, 그 밖 500 과 로그).
 * 단계 전이 오류(`TransitionError`)와 유튜브가 거절한 요청(한도, 권한, 예약할 수 없는 영상 등)은 409 다. 사용자가 고칠 수 있는 오류는 글을 그대로, 그 밖은 로그에만 남긴다.
 */
export function errorResponse(err: unknown, method: string, path: string): Response {
  return coreErrorResponse(err, method, path, {
    classify: (e) => (e instanceof TransitionError || e instanceof YouTubeApiError || e instanceof GoogleAuthError ? 409 : undefined),
  });
}

/** JSON 본문을 읽어 모양을 본다. 틀리면 400(어느 칸인지). */
export async function jsonBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ParamError('요청 본문(JSON)을 불러오지 못했습니다.');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined || issue.path.length === 0 ? '본문' : issue.path.join('.');
    throw new ParamError(`잘못된 값: ${where}${issue === undefined ? '' : ` (${issue.message})`}`);
  }
  return parsed.data;
}
