import type { AccessRules } from '@forgestead/agent-core/http/access-control.ts';
import { DeviceAuth } from './devices/auth.ts';
import { PairingService } from './devices/pairing.ts';
import { DeviceStore } from './devices/store.ts';
import { deviceApp } from './http/device-app.ts';
import { localHandler } from './http/local-app.ts';
import { DeviceProxy } from './http/proxy.ts';
import { PeerFinder } from './peers.ts';
import { DevWaitingSource } from './push/dev-source.ts';
import { ResearchJobSource, VideoJobSource } from './push/job-sources.ts';
import { ExpoPushSender, type PushSender } from './push/expo-push.ts';
import { PushWatcher, type WaitingSource } from './push/watcher.ts';

export interface HubParts {
  readonly version: string;
  /** null 이면 메모리에만 둔다(시험) */
  readonly dir: string | null;
  readonly peers: PeerFinder;
  readonly access: AccessRules;
  readonly externalUrl: string | null;
  readonly externalWarning: string | null;
  /** 푸시 알림(기본 켬). 끄면 폰이 토큰을 맡기지 못하고 알림도 보내지 않는다 */
  readonly pushEnabled?: boolean;
  /** 푸시 보내기(시험은 가짜를 넣는다). 기본 Expo 푸시 서비스 */
  readonly pushSender?: PushSender;
  /** 알릴 거리 읽기(시험은 가짜를 넣는다). 기본 dev 확인 대기, research, video 의 끝난 작업 */
  readonly waitingSources?: readonly WaitingSource[];
  readonly now?: () => number;
}

export interface Hub {
  readonly store: DeviceStore;
  readonly pairing: PairingService;
  readonly auth: DeviceAuth;
  readonly proxy: DeviceProxy;
  /** 확인, 작업 푸시. 푸시를 껐으면 null. `start()` 는 진입점이 부른다 */
  readonly push: PushWatcher | null;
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
  const pushEnabled = p.pushEnabled ?? true;
  const push = pushEnabled
    ? new PushWatcher(
        store,
        p.waitingSources ?? [new DevWaitingSource(p.peers), new ResearchJobSource(p.peers), new VideoJobSource(p.peers)],
        p.pushSender ?? new ExpoPushSender(),
      )
    : null;
  const device = deviceApp({ pairing, store, pushEnabled, auth, peers: p.peers, proxy });
  return {
    store,
    pairing,
    auth,
    proxy,
    push,
    local: localHandler({
      version: p.version,
      store,
      pairing,
      access: p.access,
      externalUrl: p.externalUrl,
      externalWarning: p.externalWarning,
      pushEnabled,
    }),
    device: (req) => device.fetch(req),
  };
}
