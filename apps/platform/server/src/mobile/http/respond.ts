import { log } from '@forgestead/agent-core/log.ts';
import type { Context } from 'hono';

import { AuthError, ConfirmNeededError, HubError } from '../errors.ts';

/** 오류 응답 본문(제품과 같은 꼴) */
export interface ErrorBody {
  readonly ok: false;
  readonly result: string;
  /** 428 일 때: 패스키로 확인(`verify`)할지, 먼저 등록(`register`)할지 */
  readonly confirm?: 'verify' | 'register';
}

/** 던진 오류를 응답으로 바꾼다. 허브 오류가 아니면 500 과 고정 글(원문은 로그에만). */
export function errorResponse(e: unknown, c: Context): Response {
  if (e instanceof AuthError) {
    log.warn(`기기 인증 실패(${e.reason}): ${c.req.method} ${new URL(c.req.url).pathname}`);
  }
  if (e instanceof ConfirmNeededError) {
    return c.json({ ok: false, result: e.message, confirm: e.passkey } satisfies ErrorBody, 428);
  }
  if (e instanceof HubError) {
    return c.json({ ok: false, result: e.message } satisfies ErrorBody, e.status);
  }
  log.error(
    `요청 처리 중 오류: ${c.req.method} ${new URL(c.req.url).pathname}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`,
  );
  return c.json({ ok: false, result: 'Forgestead에서 오류가 났습니다. 로그를 확인하세요.' } satisfies ErrorBody, 500);
}

export function notFoundResponse(c: Context): Response {
  return c.json({ ok: false, result: '없는 경로입니다.' } satisfies ErrorBody, 404);
}

/** 본문을 바이트로 읽는다. `max` 를 넘으면 413. */
export async function readBody(req: Request, max: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > max) {
    throw new HubError(413, `요청 본문은 ${max} 바이트까지입니다.`);
  }
  const body = new Uint8Array(await req.arrayBuffer());
  if (body.length > max) {
    throw new HubError(413, `요청 본문은 ${max} 바이트까지입니다.`);
  }
  return body;
}
