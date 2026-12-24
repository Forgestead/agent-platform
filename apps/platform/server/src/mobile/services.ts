import { PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import type { Hono } from 'hono';

import type { Manifests } from '../platforms/manifests.ts';
import { DeviceAuth } from './devices/auth.ts';
import { ConfirmService } from './devices/confirm.ts';
import { PairingService } from './devices/pairing.ts';
import { DeviceStore } from './devices/store.ts';
import { deviceApp } from './http/device-app.ts';
import { manageApp } from './http/manage-app.ts';
import { DeviceProxy } from './http/proxy.ts';
import type { Peers } from './peers.ts';
import { sendTest } from './push/deliver.ts';
import { StatusSource } from './push/status-source.ts';
import { PushWatcher, type WaitingSource } from './push/watcher.ts';
import { loadVapidKeys, type PushSender, WebPushSender } from './push/web-push.ts';
import { MobileSettings } from './settings.ts';
import type { Tailscale } from './tailscale.ts';

export interface HubParts {
  /** null 이면 메모리에만 둔다(시험) */
  readonly dir: string | null;
  readonly peers: Peers;
  readonly manifests: Manifests;
  /** 폰이 붙는 문을 열지 못한 까닭. 열었으면 null */
  readonly problem: string | null;
  /** 관리 화면의 Tailscale 상태와 「Tailscale로 연결」 */
  readonly tailscale: Pick<Tailscale, 'connect' | 'view'>;
  /** 웹앱 빌드 폴더(시험에서 바꾼다) */
  readonly appDir?: string;
  /** 푸시 보내기(시험은 가짜를 넣는다). 기본은 웹 푸시 */
  readonly pushSender?: PushSender;
  /** 알릴 거리 읽기(시험은 가짜를 넣는다). 기본은 아는 플랫폼 모두의 상태 */
  readonly waitingSources?: readonly WaitingSource[];
  readonly now?: () => number;
}

export interface Hub {
  readonly store: DeviceStore;
  readonly settings: MobileSettings;
  readonly pairing: PairingService;
  readonly confirm: ConfirmService;
  readonly auth: DeviceAuth;
  readonly proxy: DeviceProxy;
  /** 확인, 작업 푸시. `start()` 는 `start.ts` 가 부른다 */
  readonly push: PushWatcher;
  /** 관리 API. 틀의 `/api/mobile` 에 붙는다 */
  readonly manage: Hono;
  /** 폰이 붙는 문의 처리기 */
  readonly device: (req: Request) => Response | Promise<Response>;
}

/** 조립 한 곳. 기기를 지우면 그 기기의 nonce, 본인 확인 기록, 열린 중계를 정리한다. */
export function assembleHub(p: HubParts): Hub {
  const now = p.now ?? Date.now;
  const store = new DeviceStore(p.dir);
  const settings = new MobileSettings(p.dir);
  const pairing = new PairingService(store, now);
  const confirm = new ConfirmService(store, settings, now);
  const auth = new DeviceAuth(store, now);
  const proxy = new DeviceProxy(p.peers, p.manifests);
  pairing.onRemoved((id) => {
    auth.forget(id);
    confirm.forget(id);
    proxy.closeDevice(id);
  });
  const sender = p.pushSender ?? new WebPushSender(loadVapidKeys(p.dir));
  const push = new PushWatcher(store, p.waitingSources ?? PLATFORMS.map(({ id }) => new StatusSource(p.peers, id)), sender, now);
  const testPush = (id: string): Promise<void> => sendTest(store, sender, id, now());
  const appDir = p.appDir === undefined ? {} : { appDir: p.appDir };
  const device = deviceApp({
    pairing,
    store,
    settings,
    confirm,
    pushKey: sender.publicKey,
    testPush,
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
    manage: manageApp({
      store,
      settings,
      pairing,
      confirm,
      peers: p.peers,
      problem: p.problem,
      tailscale: p.tailscale,
      testPush,
      ...appDir,
    }),
    device: (req) => device.fetch(req),
  };
}
