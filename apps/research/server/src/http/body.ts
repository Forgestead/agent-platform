import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Context } from 'hono';

/** JSON 본문 읽기. 본문이 없거나 객체가 아니면 빈 객체. 깨진 JSON 은 400. */
export async function jsonBody(c: Context): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (text.trim() === '') {
    return {};
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new InputError('요청 본문이 JSON 이 아닙니다.');
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function text(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== 'string') {
    throw new InputError(`${key} 를 글로 주세요.`);
  }
  return v;
}

export function optionalText(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  return typeof v === 'string' ? v : null;
}

export function bool(body: Record<string, unknown>, key: string): boolean {
  const v = body[key];
  if (typeof v !== 'boolean') {
    throw new InputError(`${key} 를 true 나 false 로 주세요.`);
  }
  return v;
}

export function texts(body: Record<string, unknown>, key: string): string[] {
  const v = body[key];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
    throw new InputError(`${key} 를 글 목록으로 주세요.`);
  }
  return v as string[];
}
