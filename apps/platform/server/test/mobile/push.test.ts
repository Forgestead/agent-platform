import { createECDH } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { type Notice, NOTICE_MAX, type Status } from '@forgestead/contract/status.ts';
import { afterEach, describe, expect, test } from 'bun:test';

import { DEVICES_FILE, DeviceStore, type PushSubscription, subscriptionOf } from '../../src/mobile/devices/store.ts';
import { statusItems, StatusSource } from '../../src/mobile/push/status-source.ts';
import { pushPayload, pushText, PushWatcher, type WaitingItem, type WaitingSource } from '../../src/mobile/push/watcher.ts';
import {
  loadVapidKeys,
  type PushMessage,
  type PushResult,
  type PushSender,
  VAPID_FILE,
  WebPushSender,
} from '../../src/mobile/push/web-push.ts';
import { FakeProduct } from './support/fake-product.ts';
import { manage, pairedDevice, testHub, testPeers } from './support/hub.ts';

function subscription(name = 'phone'): PushSubscription {
  const ecdh = createECDH('prime256v1');
  return {
    endpoint: `https://web.push.apple.com/${name}`,
    keys: { p256dh: ecdh.generateKeys().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') },
  };
}
const SUB = subscription();

class RecordingSender implements PushSender {
  readonly publicKey = 'test-key';
  readonly sent: PushMessage[][] = [];
  gone: string[] = [];
  send(messages: readonly PushMessage[]): Promise<PushResult> {
    this.sent.push([...messages]);
    return Promise.resolve({ sent: messages.length - this.gone.length, gone: this.gone, failed: new Map() });
  }
}

class ListSource implements WaitingSource {
  constructor(readonly platform: PlatformId = 'dev') {}
  items: WaitingItem[] | null = [];
  calls = 0;
  waiting(): Promise<readonly WaitingItem[] | null> {
    this.calls++;
    return Promise.resolve(this.items);
  }
}

const item = (id: number, text: string, kind: WaitingItem['kind'] = 'confirm'): WaitingItem => ({
  id: `${id}:${text}`,
  kind,
  text,
  href: `/at/${id}`,
});
/** 하나만 알리는 알림이 여는 주소 */
const opens = (platform: PlatformId, w: WaitingItem): string =>
  `/#/${platform}/open/${encodeURIComponent(w.id)}/${encodeURIComponent(w.href)}`;

describe('알림 구독 맡기기', () => {
  test('승인한 기기는 구독을 맡기고 지운다. 관리 화면에 켜짐이 보인다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    const put = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify(SUB) }));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ enabled: true });
    expect(hub.store.get(device.id)!.push).toEqual(SUB);
    const page = (await (await manage(hub, 'GET', '/')).json()) as { devices: { push: boolean }[] };
    expect(page.devices[0]!.push).toBe(true);

    const del = await hub.device(device.request('DELETE', '/device/push'));
    expect(await del.json()).toEqual({ enabled: false });
    expect(hub.store.get(device.id)!.push).toBeNull();
  });

  test('승인 전 기기, 모르는 주소의 구독, 서명 없는 요청은 받지 않는다', async () => {
    const hub = testHub();
    const pending = await pairedDevice(hub, false);
    expect((await hub.device(pending.request('PUT', '/device/push', { body: JSON.stringify(SUB) }))).status).toBe(401);
    const device = await pairedDevice(hub);
    for (const bad of [
      'x',
      { ...SUB, endpoint: 'https://evil.test/x' },
      { ...SUB, endpoint: 'http://web.push.apple.com/x' },
      { endpoint: SUB.endpoint },
    ]) {
      const res = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify(bad) }));
      expect(res.status).toBe(400);
    }
    const unsigned = new Request('http://hub.test/device/push', { method: 'PUT', body: JSON.stringify(SUB) });
    expect((await hub.device(unsigned)).status).toBe(401);
    expect(hub.store.get(device.id)!.push).toBeNull();
  });

  test('구독은 아는 푸시 서비스의 것만, 쓰는 칸만 남긴다', () => {
    expect(subscriptionOf({ ...SUB, extra: 1 })).toEqual(SUB);
    expect(subscriptionOf({ ...SUB, endpoint: 'https://fcm.googleapis.com/fcm/send/x' })).not.toBeNull();
    expect(subscriptionOf({ ...SUB, endpoint: 'https://push.apple.com.evil.test/x' })).toBeNull();
    expect(subscriptionOf({ ...SUB, endpoint: 'https://web.push.apple.com:8443/x' })).toBeNull();
    expect(subscriptionOf(null)).toBeNull();
  });
});

describe('기기 목록 파일의 푸시 칸', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('앞 판의 파일을 읽으면 Expo 토큰을 버리고 구독 없음으로 둔다', () => {
    dir = mkdtempSync(join(tmpdir(), 'hub-push-'));
    const old = {
      id: 'd1',
      name: '폰',
      os: 'ios',
      publicKey: 'A'.repeat(43),
      status: 'active',
      verifyCode: '123456',
      createdAt: 1,
      approvedAt: 2,
      lastSeenAt: null,
    };
    writeFileSync(
      join(dir, DEVICES_FILE),
      JSON.stringify({
        version: 1,
        devices: [old, { ...old, id: 'd2', publicKey: 'B'.repeat(43), pushToken: 'ExponentPushToken[abcdefghijklmnop]' }],
      }),
    );
    const store = new DeviceStore(dir);
    expect(store.get('d1')!.push).toBeNull();
    expect(store.get('d2')!.push).toBeNull();
    expect(JSON.stringify(store.list())).not.toContain('ExponentPushToken');
  });
});

describe('확인 대기 알림', () => {
  async function setup(): Promise<{ hub: ReturnType<typeof testHub>; source: ListSource; sender: RecordingSender; deviceId: string }> {
    const source = new ListSource();
    const sender = new RecordingSender();
    const hub = testHub({ waitingSources: [source], pushSender: sender });
    const device = await pairedDevice(hub);
    hub.store.setPush(device.id, SUB);
    return { hub, source, sender, deviceId: device.id };
  }

  test('처음 본 대기는 알리지 않고, 새로 생긴 대기와 단계가 바뀐 대기만 알린다', async () => {
    const { hub, source, sender } = await setup();
    const watcher = hub.push!;
    source.items = [item(1, '설계 확인')];
    expect(await watcher.tick()).toBe(0);
    expect(sender.sent).toHaveLength(0);

    source.items = [item(1, '설계 확인'), item(2, '병합 확인')];
    expect(await watcher.tick()).toBe(1);
    expect(sender.sent[0]).toEqual([
      {
        to: SUB,
        payload: {
          title: '🟣 Dev',
          body: '병합 확인',
          url: opens('dev', item(2, '병합 확인')),
          tag: 'dev-2:병합 확인',
          icon: '/notice-dev.png',
        },
      },
    ]);

    // 그대로면 다시 알리지 않는다
    expect(await watcher.tick()).toBe(0);
    // 설계 -> 변경
    source.items = [item(1, '변경 확인'), item(2, '병합 확인')];
    expect(await watcher.tick()).toBe(1);
    expect(sender.sent[1]![0]!.payload.body).toBe('변경 확인');
  });

  test('제품이 꺼져 읽지 못하면(null) 기억한 대기를 지키고, 다시 뜨면 이어서 비교한다', async () => {
    const { hub, source, sender } = await setup();
    source.items = [item(1, '설계 확인')];
    await hub.push!.tick();
    source.items = null;
    await hub.push!.tick();
    source.items = [item(1, '설계 확인')];
    expect(await hub.push!.tick()).toBe(0);
    expect(sender.sent).toHaveLength(0);
  });

  test('알림을 켠 승인 기기가 없으면 제품을 묻지 않는다', async () => {
    const source = new ListSource();
    const hub = testHub({ waitingSources: [source], pushSender: new RecordingSender() });
    await pairedDevice(hub);
    expect(await hub.push!.tick()).toBe(0);
    expect(source.calls).toBe(0);
  });

  test('푸시 서비스가 없다고 답한 구독은 지운다', async () => {
    const { hub, source, sender, deviceId } = await setup();
    await hub.push!.tick();
    sender.gone = [SUB.endpoint];
    source.items = [item(5, '변경 확인')];
    expect(await hub.push!.tick()).toBe(0);
    expect(hub.store.get(deviceId)!.push).toBeNull();
  });

  test('여럿이면 한 줄에 하나씩 세 줄까지 적고 나머지는 건수로', () => {
    expect(pushText('dev', [item(1, 'a'), item(2, 'b'), item(3, 'c')]).body).toBe('a\nb\nc');
    expect(pushText('dev', [item(1, 'a'), item(2, 'b'), item(3, 'c'), item(4, 'd'), item(5, 'e')]).body).toBe('a\nb\nc\n외 2건');
  });
});

describe('웹 푸시 보내기', () => {
  test('암호화해 보내고, 410 은 없는 구독으로, 다른 실패는 건너뛴다', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answers = [201, 410, 500];
    const sender = new WebPushSender(loadVapidKeys(null), (url, init) => {
      calls.push({ url, init });
      const status = answers[calls.length - 1]!;
      return Promise.resolve(new Response(status === 500 ? '{"reason":"InternalServerError"}' : null, { status }));
    });
    const payload = { title: '비밀 제목', body: 'b', url: '/#/', tag: 't' };
    const subs = [subscription('a'), subscription('b'), subscription('c')];
    expect(await sender.send(subs.map((to) => ({ to, payload })))).toEqual({
      sent: 1,
      gone: [subs[1]!.endpoint],
      failed: new Map([[subs[2]!.endpoint, '푸시 서비스(web.push.apple.com)가 요청을 거절했습니다(500 InternalServerError).']]),
    });
    expect(calls[0]!.url).toBe(subs[0]!.endpoint);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['Content-Encoding']).toBe('aes128gcm');
    expect(headers.Authorization).toStartWith('vapid t=');
    expect(new TextDecoder().decode(calls[0]!.init.body as Uint8Array)).not.toContain('비밀');
  });

  test('VAPID 열쇠는 한 번 만들어 0600 으로 두고 다시 쓴다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-vapid-'));
    try {
      const first = loadVapidKeys(dir);
      for (let i = 0; i < 100 && !existsSync(join(dir, VAPID_FILE)); i++) {
        await Bun.sleep(10);
      }
      expect(loadVapidKeys(dir)).toEqual(first);
      if (process.platform !== 'win32') {
        expect(statSync(join(dir, VAPID_FILE)).mode & 0o777).toBe(0o600);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('플랫폼의 상태에서 알릴 거리 읽기', () => {
  let product: FakeProduct | null = null;
  afterEach(async () => {
    await product?.stop();
    product = null;
  });
  const at = (minute: number): string => new Date(Date.UTC(2026, 11, 23, 0, minute)).toISOString();
  const notice = (id: string, minute: number, rest: Partial<Notice> = {}): Notice => ({
    id,
    title: '분석: 논문 완료',
    href: '/',
    at: at(minute),
    level: 'ok',
    push: '끝난 일',
    ...rest,
  });
  const status = (rest: Partial<Status>): Status => ({
    contract: 1,
    health: { state: 'ok', message: null },
    turns: [],
    jobs: [],
    notices: [],
    ...rest,
  });

  test('할 일은 모두, 알림은 플랫폼이 보내라고 한 것만. 약속한 주소 하나만 부른다', async () => {
    product = new FakeProduct('research');
    product.answers.set(
      STATUS_PATH,
      status({
        turns: [{ id: 't-1', title: '실험 01', href: '/', at: at(0), ask: '계획 승인', place: null }],
        notices: [
          notice('a', 9, { level: 'warn', push: '판단', pushKind: 'confirm' }),
          notice('b', 8, { push: null }),
          // 종류를 주지 않는 앞 판의 플랫폼
          notice('c', 7),
          notice('d', 6, { level: 'error' }),
          notice('e', 5, { level: 'warn' }),
        ],
      }),
    );
    const peers = testPeers(product.runDir);
    expect(await new StatusSource(peers, 'research').waiting()).toEqual([
      { id: 'turn:t-1', kind: 'confirm', text: '확인 필요: 실험 01 (계획 승인)', href: '/' },
      { id: 'notice:a', kind: 'confirm', text: '분석: 논문 완료', href: '/' },
      { id: 'notice:c', kind: 'done', text: '분석: 논문 완료', href: '/' },
      { id: 'notice:d', kind: 'done', text: '분석: 논문 완료', href: '/' },
      { id: 'notice:e', kind: 'note', text: '분석: 논문 완료', href: '/' },
    ]);
    expect(product.seen.map((s) => s.path)).toEqual([STATUS_PATH]);
    // 켜져 있지 않은 플랫폼은 읽지 않는다
    expect(await new StatusSource(peers, 'video').waiting()).toBeNull();
  });

  test('약속과 다른 답은 알릴 거리로 읽지 않는다', async () => {
    product = new FakeProduct('dev');
    product.answers.set(STATUS_PATH, { ...status({}), turns: 'x' });
    await expect(new StatusSource(testPeers(product.runDir), 'dev').waiting()).rejects.toThrow('형식이 다른 응답');
  });

  test('앞의 알림이 지워져 목록 끝에 다시 올라온 오래된 알림은 새것으로 보지 않는다', async () => {
    product = new FakeProduct('video');
    const all = Array.from({ length: NOTICE_MAX + 1 }, (_, i) => notice(`n-${i}`, NOTICE_MAX + 1 - i));
    const source = new StatusSource(testPeers(product.runDir), 'video');
    product.answers.set(STATUS_PATH, status({ notices: all.slice(0, NOTICE_MAX) }));
    expect(await source.waiting()).toHaveLength(NOTICE_MAX);
    product.answers.set(STATUS_PATH, status({ notices: all.slice(1) }));
    expect((await source.waiting())!.map((w) => w.id)).not.toContain(`notice:n-${NOTICE_MAX}`);
  });
});

describe('테스트 알림', () => {
  const lastPush = async (hub: ReturnType<typeof testHub>) =>
    ((await (await manage(hub, 'GET', '/')).json()) as { devices: { push: boolean; lastPush: unknown }[] }).devices[0]!;

  test('PC 와 모바일에서 보내고, 결과가 관리 화면에 남는다', async () => {
    const pushSender = new RecordingSender();
    const hub = testHub({ pushSender });
    const device = await pairedDevice(hub);
    const path = `/devices/${device.id}/push/test`;
    expect((await manage(hub, 'POST', path)).status).toBe(400);
    expect(pushSender.sent).toHaveLength(0);
    hub.store.setPush(device.id, SUB);
    expect(await lastPush(hub)).toMatchObject({ push: true, lastPush: null });

    expect((await manage(hub, 'POST', path)).status).toBe(200);
    expect((await hub.device(device.request('POST', '/device/push/test'))).status).toBe(200);
    expect(pushSender.sent.map((m) => [m[0]!.to, m[0]!.payload.tag])).toEqual([
      [SUB, 'test'],
      [SUB, 'test'],
    ]);
    expect(await lastPush(hub)).toMatchObject({ push: true, lastPush: { at: expect.any(Number), error: null } });
    expect((await manage(hub, 'POST', '/devices/none/push/test')).status).toBe(404);
  });

  test('실패하면 이유를 돌려주고 남긴다. 없는 구독은 지운다', async () => {
    const pushSender = new RecordingSender();
    const hub = testHub({ pushSender });
    const device = await pairedDevice(hub);
    const path = `/devices/${device.id}/push/test`;
    hub.store.setPush(device.id, SUB);
    pushSender.send = () => Promise.resolve({ sent: 0, gone: [], failed: new Map([[SUB.endpoint, '403 BadJwtToken']]) });
    const res = await manage(hub, 'POST', path);
    expect(res.status).toBe(502);
    expect(((await res.json()) as { result: string }).result).toContain('BadJwtToken');
    expect(await lastPush(hub)).toMatchObject({ push: true, lastPush: { error: '403 BadJwtToken' } });

    pushSender.send = () => Promise.resolve({ sent: 0, gone: [SUB.endpoint], failed: new Map() });
    expect((await manage(hub, 'POST', path)).status).toBe(502);
    expect(await lastPush(hub)).toMatchObject({ push: false, lastPush: { error: expect.stringContaining('다시 켜세요') } });
  });
});

describe('알림 나누기', () => {
  test('폰에서 끈 종류는 그 폰에 보내지 않는다', async () => {
    const hub = testHub();
    const a = await pairedDevice(hub);
    const b = await pairedDevice(hub);
    hub.store.setPush(a.id, subscription('a'));
    hub.store.setPush(b.id, subscription('b'));
    const muted = (body: unknown) => hub.device(a.request('PUT', '/device/push/muted', { body: JSON.stringify(body) }));
    expect((await muted({ muted: ['x'] })).status).toBe(400);
    expect(await (await muted({ muted: ['done', 'note'] })).json()).toEqual({ muted: ['done', 'note'] });
    let items: readonly WaitingItem[] = [];
    const sent: PushMessage[] = [];
    const watcher = new PushWatcher(hub.store, [{ platform: 'dev', waiting: () => Promise.resolve(items) }], {
      publicKey: 'k',
      send: (m) => {
        sent.push(...m);
        return Promise.resolve({ sent: m.length, gone: [], failed: new Map() });
      },
    });
    await watcher.tick();
    items = [item(1, '이슈 완료', 'done'), item(2, '플랫폼 오류', 'note')];
    await watcher.tick();
    expect(sent.map((m) => [m.to.endpoint.at(-1), m.payload.url, m.payload.body])).toEqual([
      ['b', '/#/dev/notices', '이슈 완료\n플랫폼 오류'],
    ]);
    items = [...items, item(3, '설계 확인')];
    await watcher.tick();
    expect(sent.slice(1).map((m) => m.to.endpoint.at(-1))).toEqual(['a', 'b']);
  });

  test('알림 글: 제목은 짧은 플랫폼 이름, 본문은 확인할 것부터', () => {
    const done = item(2, '분석: 논문 완료', 'done');
    expect(pushText('research', [done, item(1, '확인 필요: 실험 01 (실험 계획 승인)')])).toEqual({
      title: 'Research',
      body: '확인 필요: 실험 01 (실험 계획 승인)\n분석: 논문 완료',
    });
    const confirm = item(1, '병합 확인');
    // 하나면 그 일을, 여럿이면 모아 보이는 화면을 연다
    expect(pushPayload('dev', [confirm], SUB.endpoint)).toMatchObject({ url: opens('dev', confirm), title: '🟣 Dev' });
    expect(pushPayload('dev', [confirm, done], SUB.endpoint).url).toBe('/#/');
    expect(pushPayload('video', [done, item(3, '분석 완료', 'done')], SUB.endpoint).url).toBe('/#/video');
    // 아이콘을 바꿀 수 있는 기기에는 색 동그라미를 붙이지 않는다
    expect(pushPayload('video', [done], 'https://fcm.googleapis.com/fcm/send/x')).toMatchObject({
      url: opens('video', done),
      title: 'Video',
      icon: '/notice-video.png',
    });
    // 뒤의 알림이 앞의 알림을 지우지 않는다
    const tag = (w: WaitingItem) => pushPayload('video', [w], SUB.endpoint).tag;
    expect(tag(done)).not.toBe(tag(item(3, '분석: 논문 완료', 'done')));
  });

  test('긴 제목은 줄이되 끝의 결과는 남긴다', () => {
    const [w] = statusItems({
      turns: [],
      notices: [
        { id: 'a', title: `분석: ${'가'.repeat(200)} 실패`, href: '/', at: new Date(0).toISOString(), level: 'error', push: '작업 실패' },
      ],
    });
    expect(w!.text).toHaveLength(70);
    expect(w!.text).toEndWith('가… 실패');
  });

  test('플랫폼마다 알림 아이콘 파일이 있다', () => {
    for (const { id } of PLATFORMS) {
      expect(existsSync(join(import.meta.dir, '../../../phone/public', `notice-${id}.png`))).toBe(true);
    }
  });

  test('제품마다 따로 기억한다: 한 제품이 처음 뜨면 그 제품만 기준으로 삼는다', async () => {
    const dev = new ListSource('dev');
    const video = new ListSource('video');
    const sender = new RecordingSender();
    const hub = testHub({ waitingSources: [dev, video], pushSender: sender });
    const device = await pairedDevice(hub);
    hub.store.setPush(device.id, SUB);
    video.items = null;
    await hub.push!.tick();
    dev.items = [item(1, '설계 확인')];
    // video 가 뜨며 처음 본 목록은 알리지 않는다
    video.items = [item(9, '작업 완료', 'done')];
    expect(await hub.push!.tick()).toBe(1);
    expect(sender.sent[0]!.map((m) => m.payload.title)).toEqual(['🟣 Dev']);
    video.items = [item(10, '대본 승인'), item(9, '작업 완료', 'done')];
    expect(await hub.push!.tick()).toBe(1);
    expect(sender.sent[1]).toEqual([
      {
        to: SUB,
        payload: {
          title: '🔴 Video',
          body: '대본 승인',
          url: opens('video', item(10, '대본 승인')),
          tag: 'video-10:대본 승인',
          icon: '/notice-video.png',
        },
      },
    ]);
  });
});
