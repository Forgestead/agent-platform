import { describe, expect, test } from 'bun:test';

import { ParamError } from '../src/http/params.ts';
import {
  checkContentLength,
  ConflictError,
  errorBody,
  errorResponse,
  NotFoundError,
  PayloadTooLargeError,
  SERVER_ERROR_TEXT,
} from '../src/http/respond.ts';
import { InputError } from '../src/platform/input-error.ts';

async function shape(res: Response): Promise<[number, unknown]> {
  return [res.status, await res.json()];
}

class TransitionError extends InputError {}

describe('오류 응답', () => {
  test('사용자가 고칠 수 있는 오류는 글을 그대로, 상태는 종류대로', async () => {
    const cases: [Error, number][] = [
      [new InputError('빈 질문'), 400],
      [new ParamError('id 없음'), 400],
      [new NotFoundError('없는 프로젝트'), 404],
      [new ConflictError('도는 중'), 409],
      [new PayloadTooLargeError('너무 큼'), 413],
    ];
    for (const [err, status] of cases) {
      expect(await shape(errorResponse(err, 'GET', '/x'))).toEqual([status, { ok: false, result: err.message }]);
    }
  });

  test('그 밖은 500 과 고정 글(원문은 화면에 보내지 않는다)', async () => {
    const res = errorResponse(new Error('SQLITE_BUSY /home/me/app.db'), 'POST', '/api/x');
    expect(await shape(res)).toEqual([500, { ok: false, result: SERVER_ERROR_TEXT }]);
    expect(await shape(errorResponse('글만 던짐', 'GET', '/'))).toEqual([500, errorBody(SERVER_ERROR_TEXT)]);
    expect(await shape(errorResponse(undefined, 'GET', '/'))).toEqual([500, errorBody(SERVER_ERROR_TEXT)]);
  });

  test('제품 오류는 classify 로 상태를 고르고, 500 글도 바꿀 수 있다', async () => {
    const options = { classify: (e: unknown) => (e instanceof TransitionError ? 409 : undefined), serverErrorText: '서버 로그를 보세요.' };
    // core 오류(InputError, 400)를 물려받은 제품 오류도 제품의 분류가 먼저다
    expect(await shape(errorResponse(new TransitionError('승인 전'), 'POST', '/', options))).toEqual([409, errorBody('승인 전')]);
    expect(await shape(errorResponse(new InputError('빈 이름'), 'POST', '/', options))).toEqual([400, errorBody('빈 이름')]);
    expect(await shape(errorResponse(new Error('x'), 'POST', '/', options))).toEqual([500, errorBody('서버 로그를 보세요.')]);
    // 500 이상을 고르면 글을 숨긴다
    expect(await shape(errorResponse(new TransitionError('비밀'), 'GET', '/', { classify: () => 503 }))).toEqual([
      500,
      errorBody(SERVER_ERROR_TEXT),
    ]);
  });

  test('응답은 JSON 이다', () => {
    expect(errorResponse(new InputError('x'), 'GET', '/').headers.get('content-type')).toStartWith('application/json');
  });

  test('본문 크기: Content-Length 가 상한을 넘으면 413 오류', () => {
    const req = (n: string | null) =>
      new Request('http://127.0.0.1/', { method: 'POST', headers: n === null ? {} : { 'content-length': n } });
    expect(() => checkContentLength(req('2000'), 1000, '1KB 까지')).toThrow(PayloadTooLargeError);
    expect(() => checkContentLength(req('1000'), 1000, '1KB 까지')).not.toThrow();
    expect(() => checkContentLength(req(null), 1000, '1KB 까지')).not.toThrow();
    expect(() => checkContentLength(req('abc'), 1000, '1KB 까지')).not.toThrow();
  });
});
