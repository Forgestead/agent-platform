import { PeerFinder, type PeerProbe } from '../../src/peers.ts';
import type { PushSender } from '../../src/push/expo-push.ts';
import type { WaitingSource } from '../../src/push/watcher.ts';
import { assembleHub, type Hub } from '../../src/services.ts';
import { TestDevice, pairRequest } from './device-client.ts';

export const LOCAL_PORT = 8800;
export const LOCAL_ORIGIN = `http://127.0.0.1:${LOCAL_PORT}`;

/** 메모리 기기 목록으로 허브를 조립한다. 알림 폴더를 주지 않으면 제품 찾기를 끈다. */
export function testHub(
  opts: {
    runDir?: string;
    now?: () => number;
    externalUrl?: string | null;
    probe?: PeerProbe;
    pushEnabled?: boolean;
    pushSender?: PushSender;
    waitingSources?: readonly WaitingSource[];
  } = {},
): Hub {
  return assembleHub({
    version: '0.0.0-test',
    dir: null,
    peers: new PeerFinder({
      runDir: opts.runDir ?? '/nonexistent',
      enabled: opts.runDir !== undefined,
      ...(opts.probe === undefined ? {} : { probe: opts.probe }),
    }),
    access: { allowedOrigins: [], allowedHosts: new Set(), port: LOCAL_PORT },
    externalUrl: opts.externalUrl === undefined ? 'http://100.64.0.1:8801' : opts.externalUrl,
    externalWarning: null,
    pushEnabled: opts.pushEnabled ?? true,
    // 시험은 밖(Expo)으로 보내지 않는다. 넣지 않으면 늘 실패하는 가짜
    pushSender: opts.pushSender ?? { send: () => Promise.reject(new Error('시험에서 보내지 않습니다')) },
    ...(opts.waitingSources === undefined ? {} : { waitingSources: opts.waitingSources }),
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });
}

/** 관리 화면이 보내는 요청(Origin 이 로컬 화면) */
export function pageRequest(method: string, path: string): Request {
  return new Request(`${LOCAL_ORIGIN}${path}`, {
    method,
    headers: { host: `127.0.0.1:${LOCAL_PORT}`, origin: LOCAL_ORIGIN, 'content-type': 'application/json' },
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
