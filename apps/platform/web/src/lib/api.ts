import type { MobileStatus, PairingStarted, SettingsPatch, TailscaleResult } from '@api/mobile.ts';
import type { PlatformView } from '@api/platforms.ts';
import type { UpdatesView } from '@api/updates.ts';

/** 틀의 API 를 부른다. 거절되면 서버가 준 까닭을 던진다. */
async function send<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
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
  updates: {
    view: () => send<UpdatesView>('GET', '/api/updates'),
    check: () => send<UpdatesView>('POST', '/api/updates/check'),
    install: (id: string) => send<UpdatesView>('POST', `/api/platforms/${id}/install`),
    remove: (id: string) => send<UpdatesView>('DELETE', `/api/platforms/${id}`),
  },
  mobile: {
    status: () => send<MobileStatus>('GET', '/api/mobile'),
    settings: (patch: SettingsPatch) => send('PATCH', '/api/mobile/settings', patch),
    tailscale: () => send<TailscaleResult>('POST', '/api/mobile/tailscale'),
    pair: () => send<PairingStarted>('POST', '/api/mobile/pairings'),
    approve: (id: string) => send('POST', `/api/mobile/devices/${encodeURIComponent(id)}/approve`),
    remove: (id: string) => send('DELETE', `/api/mobile/devices/${encodeURIComponent(id)}`),
    resetPasskey: (id: string) => send('DELETE', `/api/mobile/devices/${encodeURIComponent(id)}/passkey`),
  },
};
