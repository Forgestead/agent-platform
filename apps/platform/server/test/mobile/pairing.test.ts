import { describe, expect, test } from 'bun:test';

import {
  MAX_ACTIVE,
  MAX_PENDING,
  MAX_WRONG_CODES,
  PAIRING_CODE_TTL_MS,
  PairingService,
  PENDING_TTL_MS,
} from '../../src/mobile/devices/pairing.ts';
import { verifyCodeOf } from '../../src/mobile/devices/signature.ts';
import { DeviceStore } from '../../src/mobile/devices/store.ts';
import { HubError } from '../../src/mobile/errors.ts';
import { TestDevice } from './support/device-client.ts';

function rig(start = 1_000_000) {
  let now = start;
  const store = new DeviceStore(null);
  const pairing = new PairingService(store, () => now);
  return { store, pairing, advance: (ms: number) => (now += ms) };
}

function claimWith(pairing: PairingService, code: string, device = new TestDevice()) {
  return pairing.claim({ code, name: '폰', os: 'android', publicKey: device.publicKey });
}

function statusOf(fn: () => unknown): number {
  try {
    fn();
  } catch (e) {
    if (e instanceof HubError) {
      return e.status;
    }
    throw e;
  }
  return 0;
}

describe('페어링', () => {
  test('코드로 대기 기기를 만들고 확인 숫자는 폰이 계산한 값과 같다', () => {
    const { pairing, store } = rig();
    const device = new TestDevice();
    const { code } = pairing.start();
    const res = claimWith(pairing, code, device);
    expect(res.verifyCode).toBe(verifyCodeOf(code, device.publicKey));
    expect(res.verifyCode).toMatch(/^\d{6}$/);
    expect(store.get(res.deviceId)?.status).toBe('pending');
  });

  test('코드는 한 번만 쓴다', () => {
    const { pairing } = rig();
    const { code } = pairing.start();
    claimWith(pairing, code);
    expect(statusOf(() => claimWith(pairing, code))).toBe(400);
  });

  test('손으로 친 코드는 소문자, 빈칸, - 를 다듬어 받는다', () => {
    const { pairing } = rig();
    const { code } = pairing.start();
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
    const device = new TestDevice();
    const typed = ` ${code.slice(0, 4)}-${code.slice(4)} `.toLowerCase();
    expect(claimWith(pairing, typed, device).verifyCode).toBe(verifyCodeOf(code, device.publicKey));
  });

  test('틀린 코드가 많이 오면 열린 코드를 버린다', () => {
    const { pairing } = rig();
    const { code } = pairing.start();
    for (let i = 0; i < MAX_WRONG_CODES; i++) {
      expect(statusOf(() => claimWith(pairing, 'AAAAAAAA'))).toBe(400);
    }
    expect(statusOf(() => claimWith(pairing, code))).toBe(400);
    expect(claimWith(pairing, pairing.start().code).deviceId).toBeTruthy();
  });

  test('만료된 코드와 모르는 코드는 거부한다', () => {
    const { pairing, advance } = rig();
    const { code } = pairing.start();
    expect(statusOf(() => claimWith(pairing, 'x'.repeat(43)))).toBe(400);
    advance(PAIRING_CODE_TTL_MS);
    expect(statusOf(() => claimWith(pairing, code))).toBe(400);
  });

  test('잘못된 입력은 코드를 쓰지 않는다', () => {
    const { pairing } = rig();
    const { code } = pairing.start();
    expect(statusOf(() => pairing.claim({ code, name: '', os: 'ios', publicKey: new TestDevice().publicKey }))).toBe(400);
    expect(statusOf(() => pairing.claim({ code, name: '폰', os: 'ios', publicKey: 'short' }))).toBe(400);
    expect(statusOf(() => pairing.claim({ code, name: 'x'.repeat(41), os: 'ios', publicKey: new TestDevice().publicKey }))).toBe(400);
    expect(claimWith(pairing, code).deviceId).toBeTruthy();
  });

  test('이름의 제어 문자를 빼고 모르는 OS 는 other 로 둔다', () => {
    const { pairing, store } = rig();
    const { code } = pairing.start();
    const res = pairing.claim({ code, name: ' 폰\n\u0007 ', os: 'windows', publicKey: new TestDevice().publicKey });
    expect(store.get(res.deviceId)?.name).toBe('폰');
    expect(store.get(res.deviceId)?.os).toBe('other');
  });

  test('같은 열쇠는 두 번 등록하지 않는다', () => {
    const { pairing } = rig();
    const device = new TestDevice();
    claimWith(pairing, pairing.start().code, device);
    expect(statusOf(() => claimWith(pairing, pairing.start().code, device))).toBe(409);
  });

  test('대기와 승인 기기 수에 상한이 있다', () => {
    const { pairing } = rig();
    for (let i = 0; i < MAX_PENDING; i++) {
      claimWith(pairing, pairing.start().code);
    }
    expect(statusOf(() => claimWith(pairing, pairing.start().code))).toBe(409);

    const other = rig();
    for (let i = 0; i < MAX_ACTIVE; i++) {
      other.pairing.approve(claimWith(other.pairing, other.pairing.start().code).deviceId);
    }
    expect(statusOf(() => claimWith(other.pairing, other.pairing.start().code))).toBe(409);
  });

  test('함께 대기하던 기기를 모두 승인해도 상한을 넘지 않는다', () => {
    const { pairing } = rig();
    for (let i = 0; i < MAX_ACTIVE - 1; i++) {
      pairing.approve(claimWith(pairing, pairing.start().code).deviceId);
    }
    const a = claimWith(pairing, pairing.start().code);
    const b = claimWith(pairing, pairing.start().code);
    pairing.approve(a.deviceId);
    expect(statusOf(() => pairing.approve(b.deviceId))).toBe(409);
  });

  test('승인하면 active, 대기 시간이 지나면 사라진다', () => {
    const { pairing, store, advance } = rig();
    const a = claimWith(pairing, pairing.start().code);
    const b = claimWith(pairing, pairing.start().code);
    expect(pairing.approve(a.deviceId).status).toBe('active');
    advance(PENDING_TTL_MS);
    pairing.sweep();
    expect(store.get(a.deviceId)?.status).toBe('active');
    expect(store.get(b.deviceId)).toBeNull();
    expect(statusOf(() => pairing.approve(b.deviceId))).toBe(404);
  });

  test('지우면 듣는 쪽에 알린다', () => {
    const { pairing } = rig();
    const removed: string[] = [];
    pairing.onRemoved((id) => removed.push(id));
    const a = claimWith(pairing, pairing.start().code);
    pairing.remove(a.deviceId);
    expect(removed).toEqual([a.deviceId]);
    expect(statusOf(() => pairing.remove(a.deviceId))).toBe(404);
  });

  test('열린 코드는 최근 세 개만 남는다', () => {
    const { pairing } = rig();
    const first = pairing.start().code;
    pairing.start();
    pairing.start();
    pairing.start();
    expect(statusOf(() => claimWith(pairing, first))).toBe(400);
  });
});
