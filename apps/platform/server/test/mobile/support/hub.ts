import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import type { PeerGet } from '@forgestead/agent-core/platform/peers.ts';

import type { TailscaleResult } from '../../../src/api/mobile.ts';
import { Peers } from '../../../src/mobile/peers.ts';
import type { WaitingSource } from '../../../src/mobile/push/watcher.ts';
import type { PushSender } from '../../../src/mobile/push/web-push.ts';
import { assembleHub, type Hub } from '../../../src/mobile/services.ts';
import { Manifests } from '../../../src/platforms/manifests.ts';
import { pairRequest, TestDevice } from './device-client.ts';

export const PUBLIC_URL = 'https://my-mac.tail1234.ts.net';

export function testPeers(
  runDir: string | undefined,
  { installed = ['dev', 'research', 'video'], get }: { installed?: readonly PlatformId[] | undefined; get?: PeerGet | undefined } = {},
): Peers {
  const opts = { runDir: runDir ?? '/nonexistent', enabled: runDir !== undefined, ...(get === undefined ? {} : { get }) };
  return new Peers(opts, () => installed);
}

/** 메모리 기기 목록으로 허브를 조립한다. 알림 폴더를 주지 않으면 제품 찾기를 끈다. */
export function testHub(
  opts: {
    runDir?: string;
    now?: () => number;
    publicUrl?: string | null;
    /** 본인 확인을 요구한다(시험은 기본으로 끈다. 본인 확인 시험만 켠다) */
    confirmRequired?: boolean;
    connectTailscale?: () => Promise<TailscaleResult>;
    appDir?: string;
    installed?: readonly PlatformId[];
    get?: PeerGet;
    pushSender?: PushSender;
    waitingSources?: readonly WaitingSource[];
  } = {},
): Hub {
  const hub = assembleHub({
    dir: null,
    peers: testPeers(opts.runDir, { installed: opts.installed, get: opts.get }),
    manifests: new Manifests(),
    problem: null,
    tailscale: {
      connect: opts.connectTailscale ?? (() => Promise.resolve({ ok: false, result: '시험' })),
      view: () => Promise.resolve({ account: null, devices: [], steps: [], health: [], log: [] }),
    },
    appDir: opts.appDir ?? '/nonexistent',
    // 시험은 밖(푸시 서비스)으로 보내지 않는다. 넣지 않으면 늘 실패하는 가짜
    pushSender: opts.pushSender ?? { publicKey: 'test-key', send: () => Promise.reject(new Error('시험에서 보내지 않습니다')) },
    ...(opts.waitingSources === undefined ? {} : { waitingSources: opts.waitingSources }),
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  hub.settings.update({
    publicUrl: opts.publicUrl === undefined ? PUBLIC_URL : opts.publicUrl,
    confirmRequired: opts.confirmRequired ?? false,
  });
  return hub;
}

/** 관리 API 를 부른다. 접근 확인은 틀이 앞에서 하므로 여기에는 없다(`test/app.test.ts`) */
export async function manage(hub: Hub, method: string, path: string, body?: unknown): Promise<Response> {
  return hub.manage.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

/** 페어링을 끝까지(코드 → 대기 → 승인) 마친 기기 */
export async function pairedDevice(hub: Hub, approve = true): Promise<TestDevice> {
  const device = new TestDevice();
  const { code } = hub.pairing.start();
  const res = await hub.device(pairRequest({ code, name: '내 폰', os: 'ios', publicKey: device.publicKey }));
  if (res.status !== 201) {
    throw new Error(`페어링 실패 ${res.status}: ${await res.text()}`);
  }
  device.id = ((await res.json()) as { deviceId: string }).deviceId;
  if (approve) {
    hub.pairing.approve(device.id);
  }
  return device;
}
