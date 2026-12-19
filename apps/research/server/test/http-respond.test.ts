import { ParamError } from '@forgestead/agent-core/http/params.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { expect, test } from 'bun:test';

import type { ErrorBody } from '../src/api/views.ts';
import { ConflictError, NotFoundError } from '../src/errors.ts';
import { errorResponse, SERVER_ERROR_TEXT } from '../src/http/respond.ts';

async function reply(err: unknown): Promise<{ readonly status: number; readonly body: ErrorBody }> {
  const res = errorResponse(err, 'GET', '/api/x');
  return { status: res.status, body: (await res.json()) as ErrorBody };
}

test('고칠 수 있는 오류는 글을 그대로 { ok: false, result } 로: 입력 400, 없음 404, 충돌 409', async () => {
  expect(await reply(new InputError('이름이 비었습니다.'))).toEqual({ status: 400, body: { ok: false, result: '이름이 비었습니다.' } });
  expect(await reply(new ParamError('id 가 숫자가 아닙니다.'))).toEqual({
    status: 400,
    body: { ok: false, result: 'id 가 숫자가 아닙니다.' },
  });
  expect(await reply(new NotFoundError('없는 실험입니다: 9'))).toEqual({ status: 404, body: { ok: false, result: '없는 실험입니다: 9' } });
  expect(await reply(new ConflictError('재계획이 끝난 뒤 승인하세요.'))).toEqual({
    status: 409,
    body: { ok: false, result: '재계획이 끝난 뒤 승인하세요.' },
  });
});

test('그 밖의 오류는 500 과 고정 글: 내부 글(경로, SQL)을 내보내지 않는다', async () => {
  const r = await reply(new Error('SQLITE_ERROR: no such table at /Users/someone/secret/research-agent.db'));
  expect(r).toEqual({ status: 500, body: { ok: false, result: SERVER_ERROR_TEXT } });
  expect(JSON.stringify(r.body)).not.toContain('secret');
  expect((await reply('문자열 오류')).status).toBe(500);
});
