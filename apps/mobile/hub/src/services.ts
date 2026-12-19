import type { AccessRules } from '@forgestead/agent-core/http/access-control.ts';
import { DeviceAuth } from './devices/auth.ts';
import { PairingService } from './devices/pairing.ts';
import { DeviceStore } from './devices/store.ts';
import { deviceApp } from './http/device-app.ts';
import { localHandler } from './http/local-app.ts';
import { DeviceProxy } from './http/proxy.ts';
import { PeerFinder } from './peers.ts';

export interface HubParts {
  readonly version: string;
  /** null 이면 메모리에만 둔다(시험) */
  readonly dir: string | null;
  readonly peers: PeerFinder;
  readonly access: AccessRules;
  readonly externalUrl: string | null;
  readonly externalWarning: string | null;
  readonly now?: () => number;
}

export interface Hub {
  readonly store: DeviceStore;
  readonly pairing: PairingService;
  readonly auth: DeviceAuth;
  readonly proxy: DeviceProxy;
  /** 로컬 리스너 처리기 */
  readonly local: (req: Request) => Response | Promise<Response>;
  /** 밖 리스너 처리기 */
  readonly device: (req: Request) => Response | Promise<Response>;
}

/** 조립 한 곳. 기기를 지우면 그 기기의 nonce 와 열린 중계를 정리한다. */
export function assembleHub(p: HubParts): Hub {
  const now = p.now ?? Date.now;
  const store = new DeviceStore(p.dir);
  const pairing = new PairingService(store, now);
  const auth = new DeviceAuth(store, now);
  const proxy = new DeviceProxy(p.peers);
  pairing.onRemoved((id) => {
    auth.forget(id);
    proxy.closeDevice(id);
  });
  const device = deviceApp({ pairing, auth, peers: p.peers, proxy });
  return {
    store,
    pairing,
    auth,
    proxy,
    local: localHandler({
      version: p.version,
      store,
      pairing,
      access: p.access,
      externalUrl: p.externalUrl,
      externalWarning: p.externalWarning,
    }),
    device: (req) => device.fetch(req),
  };
}
