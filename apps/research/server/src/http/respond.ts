import { errorResponse as coreErrorResponse } from '@forgestead/agent-core/http/respond.ts';

/** 500 일 때 화면에 보이는 글. 원문(내부 경로, SQL 등)은 로그에만 남긴다. */
export const SERVER_ERROR_TEXT = '요청을 처리하지 못했습니다. 서버 로그를 확인하세요.';

/** 오류 응답 본문. core 접근 거부(403)와 같은 모양이다. */
export { errorBody } from '@forgestead/agent-core/http/respond.ts';

/**
 * 오류 -> 상태 코드와 응답(core `errorResponse`). 사용자가 고칠 수 있는 오류(400, 404, 409)는 글을 그대로,
 * 그 밖은 고정 글(500)과 로그.
 */
export function errorResponse(err: unknown, method: string, path: string): Response {
  return coreErrorResponse(err, method, path, { serverErrorText: SERVER_ERROR_TEXT });
}
