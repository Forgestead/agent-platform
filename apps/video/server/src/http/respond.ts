import { ParamError } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { log } from '@forgestead/agent-core/log.ts';
import type { z } from 'zod';

import type { ErrorBody } from '../api/types.ts';
import { NotFoundError } from '../errors.ts';
import { TransitionError } from '../stage/machine.ts';

/**
 * 요청 하나의 본문 상한. core `listen` 이 Bun 기본값(128MB)을 바꿀 길을 주지 않아 그보다 큰 본문은 처리기에 오기 전에 413 이 된다
 * (실측, core 에 요청함). 그래서 화면이 올리기 전에 이 값으로 막고, 서버도 Content-Length 로 먼저 거른다.
 */
export const UPLOAD_MAX_BYTES = 128 * 1024 * 1024;

/** 본문이 상한을 넘었다(413). */
export class PayloadTooLargeError extends Error {}

export function errorBody(message: string): ErrorBody {
  return { ok: false, result: message };
}

/** 오류 -> 상태 코드와 응답. 사용자가 고칠 수 있는 오류는 글을 그대로, 그 밖은 로그에만 남긴다. */
export function errorResponse(err: unknown, method: string, path: string): Response {
  const json = (status: number, message: string) => Response.json(errorBody(message), { status });
  if (err instanceof ParamError) {
    return json(400, err.message);
  }
  if (err instanceof NotFoundError) {
    return json(404, err.message);
  }
  if (err instanceof TransitionError) {
    return json(409, err.message);
  }
  if (err instanceof InputError) {
    return json(400, err.message);
  }
  if (err instanceof PayloadTooLargeError) {
    return json(413, err.message);
  }
  log.error(`요청 처리 중 오류: ${method} ${path} — ${(err as Error).stack ?? String(err)}`);
  return json(500, '요청을 처리하지 못했습니다.');
}

/** JSON 본문을 읽어 모양을 본다. 틀리면 400(어느 칸인지). */
export async function jsonBody<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ParamError('요청 본문(JSON)을 읽지 못했습니다.');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue === undefined || issue.path.length === 0 ? '본문' : issue.path.join('.');
    throw new ParamError(`잘못된 값: ${where}${issue === undefined ? '' : ` (${issue.message})`}`);
  }
  return parsed.data;
}

/** 본문 크기를 읽기 전에 거른다(Content-Length 가 있을 때). */
export function checkContentLength(req: Request, max: number, what: string): void {
  const length = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > max) {
    throw new PayloadTooLargeError(`${what}은(는) 한 번에 ${Math.floor(max / 1024 / 1024)}MB 까지 올릴 수 있습니다.`);
  }
}
