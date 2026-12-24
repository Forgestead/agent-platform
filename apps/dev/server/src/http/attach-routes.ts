import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Context } from 'hono';

import type { AttachResult } from '../api/common.ts';
import { contentType, MAX_BYTES } from '../attach/images.ts';

/** 질의와 작업 공간이 함께 쓰는 첨부 이미지의 올리기와 보기. */

/** 쉼표로 이은 값을 목록으로(빈 항목 제외). */
export function csv(value: string | null): string[] {
  return (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/** 이미지 한 장 올리기(본문 = 파일 바이트). `stage` 가 돌려준 이름을 답한다. */
export async function stageImage(c: Context, stage: (data: Uint8Array) => string): Promise<Response> {
  // 큰 본문은 읽기 전에 거른다(크기를 알려 준 경우). 알려 주지 않았으면 읽은 뒤 `stage` 가 거른다.
  const declared = Number(c.req.header('content-length') ?? '0');
  if (declared > MAX_BYTES) {
    return c.json({ ok: false, result: `이미지가 너무 큽니다(${MAX_BYTES / (1024 * 1024)}MB 이내).` } satisfies AttachResult);
  }
  try {
    const data = new Uint8Array(await c.req.arrayBuffer());
    return c.json({ name: stage(data), ok: true } satisfies AttachResult);
  } catch (e) {
    if (e instanceof InputError) {
      return c.json({ ok: false, result: e.message } satisfies AttachResult);
    }
    throw e;
  }
}

/** 저장된 첨부 이미지. 없으면(`file` 이 null) 404. */
export function imageResponse(c: Context, file: string | null, name: string): Response {
  if (file === null) {
    return c.body(null, 404);
  }
  return new Response(Bun.file(file), {
    headers: {
      'Content-Type': contentType(name),
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
