import { PeerFinder, type PeerProbe } from '../../src/peers.ts';
import type { TailscaleResult } from '../../src/api/hub.ts';
import type { PushSender } from '../../src/push/web-push.ts';
import type { WaitingSource } from '../../src/push/watcher.ts';
import { assembleHub, type Hub } from '../../src/services.ts';
import { TestDevice, pairRequest } from './device-client.ts';

export const LOCAL_PORT = 8800;
export const PUBLIC_URL = 'https://my-mac.tail1234.ts.net';
export const LOCAL_ORIGIN = `http://127.0.0.1:${LOCAL_PORT}`;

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
    probe?: PeerProbe;
    pushEnabled?: boolean;
    pushSender?: PushSender;
    waitingSources?: readonly WaitingSource[];
  } = {},
): Hub {
  const hub = assembleHub({
    version: '0.0.0-test',
    dir: null,
    peers: new PeerFinder({
      runDir: opts.runDir ?? '/nonexistent',
      enabled: opts.runDir !== undefined,
      ...(opts.probe === undefined ? {} : { probe: opts.probe }),
    }),
    access: { allowedOrigins: [], allowedHosts: new Set(), port: LOCAL_PORT },
    listenUrl: 'http://127.0.0.1:8801',
    listenWarning: null,
    connectTailscale: opts.connectTailscale ?? (() => Promise.resolve({ ok: false, result: '시험' })),
    appDir: opts.appDir ?? '/nonexistent',
    pushEnabled: opts.pushEnabled ?? true,
    // 시험은 밖(푸시 서비스)으로 보내지 않는다. 넣지 않으면 늘 실패하는 가짜
    pushSender: opts.pushSender ?? { publicKey: 'test-key', send: () => Promise.reject(new Error('시험에서 보내지 않습니다')) },
    ...(opts.waitingSources === undefined ? {} : { waitingSources: opts.waitingSources }),
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
  hub.settings.update({ publicUrl: opts.publicUrl === undefined ? PUBLIC_URL : opts.publicUrl, confirmRequired: opts.confirmRequired ?? false });
  return hub;
}

/** 관리 화면이 보내는 요청(Origin 이 로컬 화면) */
export function pageRequest(method: string, path: string, body?: unknown): Request {
  return new Request(`${LOCAL_ORIGIN}${path}`, {
    method,
    headers: { host: `127.0.0.1:${LOCAL_PORT}`, origin: LOCAL_ORIGIN, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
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
