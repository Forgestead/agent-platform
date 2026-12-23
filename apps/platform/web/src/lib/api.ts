import type { PlatformView } from '@api/platforms.ts';

/** 틀의 API 를 부른다. 거절되면 서버가 준 까닭을 던진다. */
async function send<T>(method: 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error('통합 틀에 이어지지 않습니다. 켜져 있는지 보세요.');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    throw new Error((data as { result?: string } | null)?.result ?? `요청이 실패했습니다(${res.status}).`);
  }
  return data as T;
}

export type Power = 'start' | 'stop' | 'restart';

export const api = {
  power: (id: string, action: Power) => send<PlatformView>('POST', `/api/platforms/${id}/${action}`),
  autostart: (id: string, on: boolean) => send<PlatformView>('PUT', `/api/platforms/${id}`, { autostart: on }),
};
