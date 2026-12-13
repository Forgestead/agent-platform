import { ParamError } from '@forgestead/agent-core/http/params.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { ErrorBody } from '../api/views.ts';
import { ConflictError, NotFoundError } from '../errors.ts';

/** 500 일 때 화면에 보이는 글. 원문(내부 경로, SQL 등)은 로그에만 남긴다. */
export const SERVER_ERROR_TEXT = '요청을 처리하지 못했습니다. 서버 로그를 확인하세요.';

/** 오류 응답 본문. core 접근 거부(403)와 같은 모양이다. */
export function errorBody(message: string): ErrorBody {
  return { ok: false, result: message };
}

/** 오류 -> 상태 코드와 응답. 사용자가 고칠 수 있는 오류(400, 404, 409)는 글을 그대로, 그 밖은 고정 글(500)과 로그. */
export function errorResponse(err: unknown, method: string, path: string): Response {
  const json = (status: number, message: string) => Response.json(errorBody(message), { status });
  if (err instanceof InputError || err instanceof ParamError) {
    return json(400, err.message);
  }
  if (err instanceof NotFoundError) {
    return json(404, err.message);
  }
  if (err instanceof ConflictError) {
    return json(409, err.message);
  }
  log.error(`요청 처리 실패: ${method} ${path}: ${(err as Error).stack ?? String(err)}`);
  return json(500, SERVER_ERROR_TEXT);
}
