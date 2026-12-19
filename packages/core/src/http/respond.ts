import type { ErrorBody } from '../api/errors.ts';
import { log } from '../log.ts';
import { InputError } from '../platform/input-error.ts';
import { ParamError } from './params.ts';

/**
 * 오류를 HTTP 응답으로 바꾼다. research, video 의 `http/respond.ts` 에 같은 코드가 있던 것을 옮겼다.
 * 라우트는 오류 본문을 직접 만들지 않고 아래 오류를 던진다. 앱의 오류 처리기(Hono `onError`)가 `errorResponse` 를 부른다.
 *
 * | 오류 | 상태 |
 * |---|---|
 * | `InputError`, `ParamError` | 400 |
 * | `NotFoundError` | 404 |
 * | `ConflictError` | 409 |
 * | `PayloadTooLargeError` | 413 |
 * | 제품이 `classify` 로 고른 오류 | 제품이 정한 상태 |
 * | 그 밖 | 500(고정 글, 원문과 스택은 로그에만) |
 */

/** 찾는 것이 없다(404). 글은 화면에 그대로 보인다. 입력이 잘못된 것은 `InputError`(400)를 쓴다. */
export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/** 지금 상태와 부딪치는 요청(409). 예: 도는 작업이 있는데 설정을 바꾼다. 끝난 뒤 다시 하면 된다. */
export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

/** 본문이 상한을 넘었다(413). */
export class PayloadTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PayloadTooLargeError';
  }
}

/** 500 일 때 화면에 보이는 기본 글. 원문(내부 경로, SQL 등)은 로그에만 남긴다. */
export const SERVER_ERROR_TEXT = '요청을 처리하지 못했습니다.';

/** 오류 응답 본문. core 접근 거부(403)와 같은 모양이다. */
export function errorBody(message: string): ErrorBody {
  return { ok: false, result: message };
}

export interface ErrorResponseOptions {
  /**
   * 제품의 오류를 상태 코드로 고른다(예: 단계 전이 오류 → 409). 고르지 않으면 undefined. 글은 오류의 `message` 다.
   * core 의 분류보다 먼저 본다.
   */
  readonly classify?: (err: unknown) => number | undefined;
  /** 500 일 때 보일 글(기본 `SERVER_ERROR_TEXT`). */
  readonly serverErrorText?: string;
}

/** 오류 → 상태 코드와 응답. 사용자가 고칠 수 있는 오류는 글을 그대로, 그 밖은 고정 글(500)과 로그. */
export function errorResponse(err: unknown, method: string, path: string, options: ErrorResponseOptions = {}): Response {
  // 제품의 분류가 먼저다: 제품 오류가 core 오류를 물려받을 수 있다(video 의 단계 전이 오류는 InputError 를 물려받고 409 다)
  const status = options.classify?.(err) ?? statusOf(err);
  if (status !== undefined && status < 500 && err instanceof Error) {
    return Response.json(errorBody(err.message), { status });
  }
  log.error(`요청 처리 실패: ${method} ${path}: ${(err as Error | undefined)?.stack ?? String(err)}`);
  return Response.json(errorBody(options.serverErrorText ?? SERVER_ERROR_TEXT), { status: 500 });
}

function statusOf(err: unknown): number | undefined {
  if (err instanceof InputError || err instanceof ParamError) {
    return 400;
  }
  if (err instanceof NotFoundError) {
    return 404;
  }
  if (err instanceof ConflictError) {
    return 409;
  }
  if (err instanceof PayloadTooLargeError) {
    return 413;
  }
  return undefined;
}

/** 본문 크기를 읽기 전에 거른다(Content-Length 가 있을 때). 넘으면 `message` 로 `PayloadTooLargeError`(413). */
export function checkContentLength(req: Request, max: number, message: string): void {
  const length = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(length) && length > max) {
    throw new PayloadTooLargeError(message);
  }
}
