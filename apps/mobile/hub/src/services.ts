import type { AccessRules } from '@forgestead/agent-core/http/access-control.ts';
import type { TailscaleResult } from './api/hub.ts';
import { DeviceAuth } from './devices/auth.ts';
import { ConfirmService } from './devices/confirm.ts';
import { PairingService } from './devices/pairing.ts';
import { DeviceStore } from './devices/store.ts';
import { deviceApp } from './http/device-app.ts';
import { localHandler } from './http/local-app.ts';
import { DeviceProxy } from './http/proxy.ts';
import type { PeerFinder } from './peers.ts';
import { DevWaitingSource } from './push/dev-source.ts';
import { ResearchJobSource, VideoJobSource } from './push/job-sources.ts';
import { WebPushSender, loadVapidKeys, type PushSender } from './push/web-push.ts';
import { PushWatcher, type WaitingSource } from './push/watcher.ts';
import { SettingsStore } from './settings.ts';

export interface HubParts {
  readonly version: string;
  /** null 이면 메모리에만 둔다(시험) */
  readonly dir: string | null;
  readonly peers: PeerFinder;
  readonly access: AccessRules;
  /** 밖 리스너 주소와 경고 */
  readonly listenUrl: string | null;
  readonly listenWarning: string | null;
  /** 관리 화면의 「Tailscale 로 연결」 */
  readonly connectTailscale: () => Promise<TailscaleResult>;
  /** 웹앱 빌드 폴더(시험에서 바꾼다) */
  readonly appDir?: string;
  /** 폰 알림(기본 켬). 끄면 폰이 구독을 맡기지 못하고 알림도 보내지 않는다 */
  readonly pushEnabled?: boolean;
  /** 푸시 보내기(시험은 가짜를 넣는다). 기본은 웹 푸시 */
  readonly pushSender?: PushSender;
  /** 알릴 거리 읽기(시험은 가짜를 넣는다). 기본은 세 제품 모두 */
  readonly waitingSources?: readonly WaitingSource[];
  readonly now?: () => number;
}

export interface Hub {
  readonly store: DeviceStore;
  readonly settings: SettingsStore;
  readonly pairing: PairingService;
  readonly confirm: ConfirmService;
  readonly auth: DeviceAuth;
  readonly proxy: DeviceProxy;
  /** 확인, 작업 푸시. 푸시를 껐으면 null. `start()` 는 진입점이 부른다 */
  readonly push: PushWatcher | null;
  /** 로컬 리스너 처리기 */
  readonly local: (req: Request) => Response | Promise<Response>;
  /** 밖 리스너 처리기 */
  readonly device: (req: Request) => Response | Promise<Response>;
}

/** 조립 한 곳. 기기를 지우면 그 기기의 nonce, 본인 확인 기록, 열린 중계를 정리한다. */
export function assembleHub(p: HubParts): Hub {
  const now = p.now ?? Date.now;
  const store = new DeviceStore(p.dir);
  const settings = new SettingsStore(p.dir);
  const pairing = new PairingService(store, now);
  const confirm = new ConfirmService(store, settings, now);
  const auth = new DeviceAuth(store, now);
  const proxy = new DeviceProxy(p.peers);
  pairing.onRemoved((id) => {
    auth.forget(id);
    confirm.forget(id);
    proxy.closeDevice(id);
  });
  const sender = (p.pushEnabled ?? true) ? (p.pushSender ?? new WebPushSender(loadVapidKeys(p.dir))) : null;
  const push =
    sender === null
      ? null
      : new PushWatcher(
          store,
          p.waitingSources ?? [new DevWaitingSource(p.peers), new ResearchJobSource(p.peers), new VideoJobSource(p.peers)],
          sender,
        );
  const appDir = p.appDir === undefined ? {} : { appDir: p.appDir };
  const device = deviceApp({
    pairing,
    store,
    settings,
    confirm,
    pushKey: sender?.publicKey ?? null,
    auth,
    peers: p.peers,
    proxy,
    ...appDir,
  });
  return {
    store,
    settings,
    pairing,
    confirm,
    auth,
    proxy,
    push,
    local: localHandler({
      version: p.version,
      store,
      settings,
      pairing,
      confirm,
      peers: p.peers,
      access: p.access,
      listenUrl: p.listenUrl,
      listenWarning: p.listenWarning,
      pushEnabled: sender !== null,
      connectTailscale: p.connectTailscale,
      ...appDir,
    }),
    device: (req) => device.fetch(req),
  };
}
