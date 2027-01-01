import type { AgentsView, HarnessView } from '@api/agents.ts';
import type { ClaudeView } from '@api/claude.ts';
import type { MobileStatus, PairingStarted, SettingsPatch, TailscaleResult, TailscaleView } from '@api/mobile.ts';
import type { PaceRules, PaceView } from '@api/pace.ts';
import type { PlatformView } from '@api/platforms.ts';
import type { SearchView } from '@api/search.ts';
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
    throw new Error('Forgestead에 연결할 수 없습니다. 실행 중인지 확인하세요.');
  }
  const data = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    throw new Error((data as { result?: string } | null)?.result ?? `요청이 실패했습니다(${res.status}).`);
  }
  return data as T;
}

export const api = {
  search: (query: string) => send<SearchView>('GET', `/api/search?q=${encodeURIComponent(query)}`),
  enable: (id: string, enabled: boolean) => send<PlatformView>('PUT', `/api/platforms/${id}`, { enabled }),
  claude: {
    view: () => send<ClaudeView>('GET', '/api/claude'),
    check: () => send<ClaudeView>('POST', '/api/claude/check'),
  },
  pace: {
    view: () => send<PaceView>('GET', '/api/pace'),
    set: (rules: PaceRules) => send<PaceView>('PUT', '/api/pace', rules),
  },
  agents: {
    view: () => send<AgentsView>('GET', '/api/agents'),
    save: (next: AgentsView) => send<AgentsView>('PUT', '/api/agents', next),
    harness: () => send<HarnessView>('GET', '/api/harness'),
  },
  updates: {
    view: () => send<UpdatesView>('GET', '/api/updates'),
    check: () => send<UpdatesView>('POST', '/api/updates/check'),
    install: (id: string) => send<UpdatesView>('POST', `/api/platforms/${id}/install`),
    remove: (id: string) => send<UpdatesView>('DELETE', `/api/platforms/${id}`),
  },
  mobile: {
    status: () => send<MobileStatus>('GET', '/api/mobile'),
    settings: (patch: SettingsPatch) => send('PATCH', '/api/mobile/settings', patch),
    tailscale: () => send<TailscaleView>('GET', '/api/mobile/tailscale'),
    connect: () => send<TailscaleResult>('POST', '/api/mobile/tailscale'),
    pair: () => send<PairingStarted>('POST', '/api/mobile/pairings'),
    approve: (id: string) => send('POST', `/api/mobile/devices/${encodeURIComponent(id)}/approve`),
    remove: (id: string) => send('DELETE', `/api/mobile/devices/${encodeURIComponent(id)}`),
    testPush: (id: string) => send('POST', `/api/mobile/devices/${encodeURIComponent(id)}/push/test`),
    resetPasskey: (id: string) => send('DELETE', `/api/mobile/devices/${encodeURIComponent(id)}/passkey`),
  },
};
