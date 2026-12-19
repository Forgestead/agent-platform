import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEVICES_FILE, DeviceStore, isPushToken } from '../src/devices/store.ts';
import { PeerFinder } from '../src/peers.ts';
import { DevWaitingSource, waitingFromOverview } from '../src/push/dev-source.ts';
import { EXPO_PUSH_URL, ExpoPushSender, type PushMessage, type PushResult, type PushSender } from '../src/push/expo-push.ts';
import { PushWatcher, pushText, type WaitingItem, type WaitingSource } from '../src/push/watcher.ts';
import { FakeProduct } from './support/fake-product.ts';
import { pageRequest, pairedDevice, testHub } from './support/hub.ts';

const TOKEN = 'ExponentPushToken[abcdefghijklmnop12345]';

class RecordingSender implements PushSender {
  readonly sent: PushMessage[][] = [];
  gone: string[] = [];
  send(messages: readonly PushMessage[]): Promise<PushResult> {
    this.sent.push([...messages]);
    return Promise.resolve({ sent: messages.length - this.gone.length, gone: this.gone });
  }
}

class ListSource implements WaitingSource {
  items: WaitingItem[] | null = [];
  calls = 0;
  waiting(): Promise<readonly WaitingItem[] | null> {
    this.calls++;
    return Promise.resolve(this.items);
  }
}

const wait = (id: number, state: string): WaitingItem => ({ platform: 'dev', id, state });

describe('푸시 토큰 맡기기', () => {
  test('승인한 기기는 토큰을 맡기고 지운다. 관리 화면에 켜짐이 보인다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    const put = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify({ token: TOKEN }) }));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ enabled: true });
    expect(hub.store.get(device.id)!.pushToken).toBe(TOKEN);
    const page = (await (await hub.local(pageRequest('GET', '/api/hub'))).json()) as { pushEnabled: boolean; devices: { push: boolean }[] };
    expect(page.pushEnabled).toBe(true);
    expect(page.devices[0]!.push).toBe(true);

    const del = await hub.device(device.request('DELETE', '/device/push'));
    expect(await del.json()).toEqual({ enabled: false });
    expect(hub.store.get(device.id)!.pushToken).toBeNull();
  });

  test('승인 전 기기, 토큰이 아닌 글, 서명 없는 요청은 받지 않는다', async () => {
    const hub = testHub();
    const pending = await pairedDevice(hub, false);
    expect((await hub.device(pending.request('PUT', '/device/push', { body: JSON.stringify({ token: TOKEN }) }))).status).toBe(401);
    const device = await pairedDevice(hub);
    for (const token of ['x', 'ExponentPushToken[a b]', 'https://evil.test', 42]) {
      const res = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify({ token }) }));
      expect(res.status).toBe(400);
    }
    const unsigned = new Request('http://hub.test/device/push', { method: 'PUT', body: JSON.stringify({ token: TOKEN }) });
    expect((await hub.device(unsigned)).status).toBe(401);
    expect(hub.store.get(device.id)!.pushToken).toBeNull();
  });

  test('허브에서 푸시를 껐으면 409', async () => {
    const hub = testHub({ pushEnabled: false });
    const device = await pairedDevice(hub);
    const res = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify({ token: TOKEN }) }));
    expect(res.status).toBe(409);
    expect(hub.push).toBeNull();
  });

  test('토큰 꼴', () => {
    expect(isPushToken(TOKEN)).toBe(true);
    expect(isPushToken('ExpoPushToken[abcdefgh-_12]')).toBe(true);
    expect(isPushToken('ExponentPushToken[]')).toBe(false);
    expect(isPushToken('ExponentPushToken[abc]x')).toBe(false);
    expect(isPushToken(null)).toBe(false);
  });
});

describe('기기 목록 파일의 푸시 칸', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('앞 판(푸시 칸 없음)의 파일을 읽으면 토큰 없음으로 둔다', () => {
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
    writeFileSync(join(dir, DEVICES_FILE), JSON.stringify({ version: 1, devices: [old, { ...old, id: 'd2', publicKey: 'B'.repeat(43), pushToken: TOKEN }] }));
    const store = new DeviceStore(dir);
    expect(store.get('d1')!.pushToken).toBeNull();
    expect(store.get('d2')!.pushToken).toBe(TOKEN);
  });
});

describe('확인 대기 알림', () => {
  async function setup(): Promise<{ hub: ReturnType<typeof testHub>; source: ListSource; sender: RecordingSender; deviceId: string }> {
    const source = new ListSource();
    const sender = new RecordingSender();
    const hub = testHub({ waitingSource: source, pushSender: sender });
    const device = await pairedDevice(hub);
    hub.store.setPushToken(device.id, TOKEN);
    return { hub, source, sender, deviceId: device.id };
  }

  test('처음 본 대기는 알리지 않고, 새로 생긴 대기와 단계가 바뀐 대기만 알린다', async () => {
    const { hub, source, sender } = await setup();
    const watcher = hub.push!;
    source.items = [wait(1, 'DESIGN_WAIT')];
    expect(await watcher.tick()).toBe(0);
    expect(sender.sent).toHaveLength(0);

    source.items = [wait(1, 'DESIGN_WAIT'), wait(2, 'MERGE_WAIT')];
    expect(await watcher.tick()).toBe(1);
    expect(sender.sent[0]).toEqual([
      { to: TOKEN, title: 'Dev Agent 확인 대기', body: '확인할 일이 생겼습니다(병합 1건).', data: { screen: 'confirm' } },
    ]);

    // 그대로면 다시 알리지 않는다
    expect(await watcher.tick()).toBe(0);
    // 설계 -> 변경
    source.items = [wait(1, 'REVIEW_WAIT'), wait(2, 'MERGE_WAIT')];
    expect(await watcher.tick()).toBe(1);
    expect(sender.sent[1]![0]!.body).toBe('확인할 일이 생겼습니다(변경 1건).');
  });

  test('제품이 꺼져 읽지 못하면(null) 기억한 대기를 지키고, 다시 뜨면 이어서 비교한다', async () => {
    const { hub, source, sender } = await setup();
    source.items = [wait(1, 'DESIGN_WAIT')];
    await hub.push!.tick();
    source.items = null;
    await hub.push!.tick();
    source.items = [wait(1, 'DESIGN_WAIT')];
    expect(await hub.push!.tick()).toBe(0);
    expect(sender.sent).toHaveLength(0);
  });

  test('알림을 켠 승인 기기가 없으면 제품을 묻지 않는다', async () => {
    const source = new ListSource();
    const hub = testHub({ waitingSource: source, pushSender: new RecordingSender() });
    await pairedDevice(hub);
    expect(await hub.push!.tick()).toBe(0);
    expect(source.calls).toBe(0);
  });

  test('Expo 가 없는 기기라고 답한 토큰은 지운다', async () => {
    const { hub, source, sender, deviceId } = await setup();
    await hub.push!.tick();
    sender.gone = [TOKEN];
    source.items = [wait(5, 'REVIEW_WAIT')];
    expect(await hub.push!.tick()).toBe(0);
    expect(hub.store.get(deviceId)!.pushToken).toBeNull();
  });

  test('알림 글은 단계별 건수만 적는다', () => {
    expect(pushText([wait(1, 'DESIGN_WAIT'), wait(2, 'DESIGN_WAIT'), wait(3, 'MERGE_WAIT'), wait(4, 'X')]).body).toBe(
      '확인할 일이 생겼습니다(설계 2건, 병합 1건, 확인 1건).',
    );
  });
});

describe('Expo 푸시 보내기', () => {
  test('묶어 보내고, 표의 ok 와 DeviceNotRegistered 를 센다', async () => {
    const calls: { url: string; body: unknown }[] = [];
    const sender = new ExpoPushSender((url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return Promise.resolve(
        Response.json({ data: [{ status: 'ok', id: 'a' }, { status: 'error', details: { error: 'DeviceNotRegistered' } }, { status: 'error' }] }),
      );
    });
    const msg = (to: string): PushMessage => ({ to, title: 't', body: 'b', data: { screen: 'confirm' } });
    const result = await sender.send([msg('A'), msg('B'), msg('C')]);
    expect(result).toEqual({ sent: 1, gone: ['B'] });
    expect(calls[0]!.url).toBe(EXPO_PUSH_URL);
    expect((calls[0]!.body as { channelId: string }[])[0]!.channelId).toBe('confirm');
  });

  test('Expo 가 오류로 답하면 던진다(감시가 받아 로그만 남긴다)', async () => {
    const sender = new ExpoPushSender(() => Promise.resolve(new Response('x', { status: 503 })));
    await expect(sender.send([{ to: 'A', title: 't', body: 'b', data: {} }])).rejects.toThrow('503');
  });
});

describe('dev 확인 대기 읽기', () => {
  let product: FakeProduct | null = null;
  afterEach(async () => {
    await product?.stop();
    product = null;
  });

  test('현황의 waiting 세션만 고른다', () => {
    expect(
      waitingFromOverview({
        sessions: [
          { id: 1, state: 'DESIGN_WAIT', waiting: true },
          { id: 2, state: 'FIXING', waiting: false },
          { id: '3', state: 'MERGE_WAIT', waiting: true },
        ],
      }),
    ).toEqual([wait(1, 'DESIGN_WAIT')]);
    expect(waitingFromOverview({})).toEqual([]);
  });

  test('떠 있는 dev 의 현황을 127.0.0.1 로 읽고, 꺼져 있으면 null', async () => {
    product = new FakeProduct('dev');
    product.overview = { sessions: [{ id: 7, state: 'REVIEW_WAIT', waiting: true }] };
    const source = new DevWaitingSource(new PeerFinder({ runDir: product.runDir, enabled: true }));
    expect(await source.waiting()).toEqual([wait(7, 'REVIEW_WAIT')]);
    expect(product.seen.at(-1)!.path).toBe('/api/agent/overview?limit=50');
    const off = new DevWaitingSource(new PeerFinder({ runDir: '/nonexistent', enabled: true }));
    expect(await off.waiting()).toBeNull();
  });
});
