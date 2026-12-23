import { afterEach, describe, expect, test } from 'bun:test';
import { createECDH } from 'node:crypto';
import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEVICES_FILE, DeviceStore, subscriptionOf, type PushSubscription } from '../src/devices/store.ts';
import { PeerFinder } from '../src/peers.ts';
import { DevWaitingSource, finishedAsks, noticeItems, waitingFromOverview, waitingWorkspaces } from '../src/push/dev-source.ts';
import {
  VAPID_FILE,
  WebPushSender,
  loadVapidKeys,
  type PushMessage,
  type PushResult,
  type PushSender,
} from '../src/push/web-push.ts';
import {
  PLAN_READY,
  RESEARCH_JOBS_PER_PROJECT,
  REVIEW_READY,
  ResearchJobSource,
  VIDEO_JOBS_PATH,
  VideoJobSource,
  labItems,
  researchItems,
  videoItems,
} from '../src/push/job-sources.ts';
import { PushWatcher, pushPayload, pushText, type WaitingItem, type WaitingSource } from '../src/push/watcher.ts';
import { FakeProduct } from './support/fake-product.ts';
import { pageRequest, pairedDevice, testHub } from './support/hub.ts';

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
    return Promise.resolve({ sent: messages.length - this.gone.length, gone: this.gone });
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

const wait = (id: number, state: string): WaitingItem => ({ platform: 'dev', id, state });

describe('알림 구독 맡기기', () => {
  test('승인한 기기는 구독을 맡기고 지운다. 관리 화면에 켜짐이 보인다', async () => {
    const hub = testHub();
    const device = await pairedDevice(hub);
    const put = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify(SUB) }));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ enabled: true });
    expect(hub.store.get(device.id)!.push).toEqual(SUB);
    const page = (await (await hub.local(pageRequest('GET', '/api/hub'))).json()) as { pushEnabled: boolean; devices: { push: boolean }[] };
    expect(page.pushEnabled).toBe(true);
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
    for (const bad of ['x', { ...SUB, endpoint: 'https://evil.test/x' }, { ...SUB, endpoint: 'http://web.push.apple.com/x' }, { endpoint: SUB.endpoint }]) {
      const res = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify(bad) }));
      expect(res.status).toBe(400);
    }
    const unsigned = new Request('http://hub.test/device/push', { method: 'PUT', body: JSON.stringify(SUB) });
    expect((await hub.device(unsigned)).status).toBe(401);
    expect(hub.store.get(device.id)!.push).toBeNull();
  });

  test('허브에서 푸시를 껐으면 409', async () => {
    const hub = testHub({ pushEnabled: false });
    const device = await pairedDevice(hub);
    const res = await hub.device(device.request('PUT', '/device/push', { body: JSON.stringify(SUB) }));
    expect(res.status).toBe(409);
    expect(hub.push).toBeNull();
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
    writeFileSync(join(dir, DEVICES_FILE), JSON.stringify({ version: 1, devices: [old, { ...old, id: 'd2', publicKey: 'B'.repeat(43), pushToken: 'ExponentPushToken[abcdefghijklmnop]' }] }));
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
    source.items = [wait(1, 'DESIGN_WAIT')];
    expect(await watcher.tick()).toBe(0);
    expect(sender.sent).toHaveLength(0);

    source.items = [wait(1, 'DESIGN_WAIT'), wait(2, 'MERGE_WAIT')];
    expect(await watcher.tick()).toBe(1);
    expect(sender.sent[0]).toEqual([
      { to: SUB, payload: { title: 'Dev Agent', body: '확인할 일이 생겼습니다(병합 1건).', url: '/#/', tag: 'dev-confirm' } },
    ]);

    // 그대로면 다시 알리지 않는다
    expect(await watcher.tick()).toBe(0);
    // 설계 -> 변경
    source.items = [wait(1, 'REVIEW_WAIT'), wait(2, 'MERGE_WAIT')];
    expect(await watcher.tick()).toBe(1);
    expect(sender.sent[1]![0]!.payload.body).toBe('확인할 일이 생겼습니다(변경 1건).');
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
    const hub = testHub({ waitingSources: [source], pushSender: new RecordingSender() });
    await pairedDevice(hub);
    expect(await hub.push!.tick()).toBe(0);
    expect(source.calls).toBe(0);
  });

  test('푸시 서비스가 없다고 답한 구독은 지운다', async () => {
    const { hub, source, sender, deviceId } = await setup();
    await hub.push!.tick();
    sender.gone = [SUB.endpoint];
    source.items = [wait(5, 'REVIEW_WAIT')];
    expect(await hub.push!.tick()).toBe(0);
    expect(hub.store.get(deviceId)!.push).toBeNull();
  });

  test('알림 글은 단계별 건수만 적는다', () => {
    expect(pushText('dev', [wait(1, 'DESIGN_WAIT'), wait(2, 'DESIGN_WAIT'), wait(3, 'MERGE_WAIT'), wait(4, 'X')]).body).toBe(
      '확인할 일이 생겼습니다(설계 2건, 병합 1건, 확인 1건).',
    );
  });
});

describe('웹 푸시 보내기', () => {
  test('암호화해 보내고, 410 은 없는 구독으로, 다른 실패는 건너뛴다', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const answers = [201, 410, 500];
    const sender = new WebPushSender(loadVapidKeys(null), (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(null, { status: answers[calls.length - 1]! }));
    });
    const payload = { title: '비밀 제목', body: 'b', url: '/#/', tag: 't' };
    const subs = [subscription('a'), subscription('b'), subscription('c')];
    expect(await sender.send(subs.map((to) => ({ to, payload })))).toEqual({ sent: 1, gone: [subs[1]!.endpoint] });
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
    expect(product.seen.map((s) => s.path)).toEqual(['/api/agent/overview?limit=50', '/api/research?limit=20', '/api/workspaces', '/api/notifications']);
    const off = new DevWaitingSource(new PeerFinder({ runDir: '/nonexistent', enabled: true }));
    expect(await off.waiting()).toBeNull();
  });
});

describe('새로 알리는 것', () => {
  test('dev: 끝난 질의(후속도 새로)와 작업 공간의 실행 확인', () => {
    expect(
      finishedAsks({
        threads: [
          { id: 3, state: 'DONE', followups: 2 },
          { id: 4, state: 'RUNNING', followups: 0 },
          { id: 5, state: 'FAILED', followups: 0 },
        ],
      }),
    ).toEqual([wait(3002, 'ASK_DONE'), wait(5000, 'ASK_FAILED')]);
    expect(waitingWorkspaces({ workspaces: [{ id: 1, waiting: 0 }, { id: 2, waiting: 1 }] })).toEqual([wait(2, 'WORKSPACE_WAIT')]);
  });

  test('dev 알림함: 끝, 실패, 오류, 안내만 고르고 진행 안내와 겹치는 것은 뺀다', () => {
    const states = (rows: readonly (readonly [string, string, string])[]) =>
      noticeItems({ items: rows.map(([kind, level, title], i) => ({ id: i, kind, level, title })) }).map((w) => w.state);
    expect(
      states([
        ['issue', 'ok', '완료 acme/shop#1'],
        ['issue', 'err', '실패 acme/shop#2 (분석)'],
        ['issue', 'info', 'PR 올림 acme/shop#3'],
        ['issue', 'wait', '⏰ acme/shop#4 설계안 확인을 4시간째 기다리고 있습니다.'],
        ['issue', 'warn', '⚠ Claude 사용량 한도에 도달했습니다'],
        ['issue', 'warn', '중단됨 acme/shop#5 (PR 이 병합 없이 닫힘).'],
        ['workspace', 'ok', '집 완료: 정리'],
        ['workspace', 'err', '집 실패: 정리'],
        ['research', 'err', "루틴 '아침' 접수 실패"],
        ['system', 'err', '오류: DB'],
        ['system', 'warn', '자동 병합 설정이 바뀜: x'],
      ]),
    ).toEqual([
      'ISSUE_DONE',
      'ISSUE_FAILED',
      'PR_OPENED',
      'WAIT_REMIND',
      'USAGE_LIMIT',
      'ISSUE_NOTE',
      'WORKSPACE_DONE',
      'WORKSPACE_FAILED',
      'ROUTINE_FAILED',
      'SYSTEM_ERROR',
      'SETTING_CHANGED',
    ]);
    expect(
      states([
        ['issue', 'wait', '설계안 acme/shop#1'],
        ['issue', 'info', '분석 시작: acme/shop#1'],
        ['issue', 'err', '검증 실패 → 자동 재수정 1/2 (shop#1)'],
        ['issue', 'warn', '중단됨 shop#1 (사용자 요청).'],
        ['issue', 'info', '사용량 한도가 풀려 shop#1 을(를) 자동으로 이어갑니다'],
        ['workspace', 'warn', '집 확인 필요: Bash'],
        ['research', 'ok', '리서치 #1 완료: x'],
        ['system', 'info', 'Dev Agent 시작됨'],
        ['system', 'err', '오류: 이슈 에이전트 shop#2 분석'],
      ]),
    ).toEqual([]);
  });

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
        return Promise.resolve({ sent: m.length, gone: [] });
      },
    });
    await watcher.tick();
    items = [wait(1, 'ISSUE_DONE'), wait(2, 'SYSTEM_ERROR')];
    await watcher.tick();
    expect(sent.map((m) => [m.to.endpoint.at(-1), m.payload.url, m.payload.body])).toEqual([
      ['b', '/#/dev/notices', '작업이 끝났습니다(이슈 완료 1건). 알림이 있습니다(플랫폼 오류 1건).'],
    ]);
    items = [...items, wait(3, 'DESIGN_WAIT')];
    await watcher.tick();
    expect(sent.slice(1).map((m) => m.to.endpoint.at(-1))).toEqual(['a', 'b']);
  });

  test('research: 연구실 작업의 끝과 승인 요청', () => {
    expect(labItems([{ id: 1, state: 'MERGED' }, { id: 2, state: 'CANCELLED' }, { id: 3, state: 'ESCALATED' }], [{ id: 1, state: 'PENDING' }])).toEqual([
      { platform: 'research', id: 1, state: 'LAB_DONE' },
      { platform: 'research', id: 3, state: 'LAB_ESCALATED' },
      { platform: 'research', id: 1, state: 'LAB_APPROVAL' },
    ]);
  });
});

describe('research, video 작업 알림', () => {
  let products: FakeProduct[] = [];
  afterEach(async () => {
    await Promise.all(products.map((p) => p.stop()));
    products = [];
  });

  test('끝난 작업만, 승인 대기를 따로 표시한다(중단, 도는 작업, research 대화는 빼고)', () => {
    expect(
      researchItems([
        { id: 1, kind: 'EXP_PLAN', status: 'DONE' },
        { id: 2, kind: 'EXP_PLAN', status: 'FAILED' },
        { id: 3, kind: 'ANALYZE', status: 'DONE' },
        { id: 4, kind: 'EXP_RUN', status: 'RUNNING' },
        { id: 5, kind: 'CHAT_RUN', status: 'DONE' },
        { id: 8, kind: 'H_WORK', status: 'DONE' },
        { id: 6, kind: 'SEARCH', status: 'ABORTED' },
        { id: '7', kind: 'SEARCH', status: 'DONE' },
      ]),
    ).toEqual([
      { platform: 'research', id: 1, state: PLAN_READY },
      { platform: 'research', id: 2, state: 'FAILED' },
      { platform: 'research', id: 3, state: 'DONE' },
    ]);
    expect(
      videoItems([
        { id: 1, kind: 'PLAN', status: 'DONE' },
        { id: 2, kind: 'REVISE', status: 'DONE' },
        { id: 3, kind: 'MATERIAL', status: 'DONE' },
        { id: 4, kind: 'SCENES', status: 'FAILED' },
        { id: 5, kind: 'SCRIPT', status: 'QUEUED' },
        // 채팅은 고친 판이 승인을 기다릴 때만
        { id: 6, kind: 'CHAT', status: 'DONE', result: { text: '답', changes: [] } },
        { id: 7, kind: 'CHAT', status: 'FAILED', result: null },
        { id: 8, kind: 'CHAT', status: 'DONE', result: { text: '답', changes: [{ label: '대본 3판', items: [], screen: 'script' }] } },
      ]),
    ).toEqual([
      { platform: 'video', id: 1, state: REVIEW_READY },
      { platform: 'video', id: 2, state: REVIEW_READY },
      { platform: 'video', id: 3, state: 'DONE' },
      { platform: 'video', id: 4, state: 'FAILED' },
      { platform: 'video', id: 8, state: REVIEW_READY },
    ]);
  });

  test('알림 글: 확인할 것과 끝난 작업을 나눠 건수만', () => {
    const r = (id: number, state: string): WaitingItem => ({ platform: 'research', id, state });
    expect(pushText('research', [r(1, PLAN_READY), r(2, 'DONE'), r(3, 'DONE'), r(4, 'FAILED')])).toEqual({
      title: 'Research Agent',
      body: '확인할 일이 생겼습니다(실험 계획 승인 1건). 작업이 끝났습니다(완료 2건, 실패 1건).',
    });
    expect(pushText('video', [{ platform: 'video', id: 1, state: 'DONE' }]).body).toBe('작업이 끝났습니다(완료 1건).');
    expect(pushPayload('dev', [wait(1, 'MERGE_WAIT')])).toMatchObject({ url: '/#/', tag: 'dev-confirm' });
    expect(pushPayload('video', [{ platform: 'video', id: 1, state: 'DONE' }])).toMatchObject({ url: '/#/video', tag: 'video-done' });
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
    dev.items = [wait(1, 'DESIGN_WAIT')];
    // video 가 뜨며 처음 본 목록은 알리지 않는다
    video.items = [{ platform: 'video', id: 9, state: 'DONE' }];
    expect(await hub.push!.tick()).toBe(1);
    expect(sender.sent[0]!.map((m) => m.payload.title)).toEqual(['Dev Agent']);
    video.items = [{ platform: 'video', id: 10, state: REVIEW_READY }, { platform: 'video', id: 9, state: 'DONE' }];
    expect(await hub.push!.tick()).toBe(1);
    expect(sender.sent[1]).toEqual([
      { to: SUB, payload: { title: 'Video Agent', body: '확인할 일이 생겼습니다(판 승인 1건).', url: '/#/', tag: 'video-confirm' } },
    ]);
  });

  test('떠 있는 research 의 프로젝트마다 작업을 읽고, video 는 작업 목록 하나를 읽는다', async () => {
    const research = new FakeProduct('research');
    products.push(research);
    research.answers.set('/api/projects', [{ id: 1 }, { id: 2 }]);
    research.answers.set(`/api/projects/1/jobs?limit=${RESEARCH_JOBS_PER_PROJECT}`, [{ id: 11, kind: 'ANALYZE', status: 'DONE' }]);
    research.answers.set(`/api/projects/2/jobs?limit=${RESEARCH_JOBS_PER_PROJECT}`, [{ id: 21, kind: 'EXP_PLAN', status: 'DONE' }]);
    const rs = new ResearchJobSource(new PeerFinder({ runDir: research.runDir, enabled: true }));
    expect(await rs.waiting()).toEqual([
      { platform: 'research', id: 21, state: PLAN_READY },
      { platform: 'research', id: 11, state: 'DONE' },
    ]);

    const video = new FakeProduct('video');
    products.push(video);
    video.answers.set(VIDEO_JOBS_PATH, [{ id: 5, kind: 'SCRIPT', status: 'DONE' }]);
    const vs = new VideoJobSource(new PeerFinder({ runDir: video.runDir, enabled: true }));
    expect(await vs.waiting()).toEqual([{ platform: 'video', id: 5, state: REVIEW_READY }]);
    expect(await new VideoJobSource(new PeerFinder({ runDir: '/nonexistent', enabled: true })).waiting()).toBeNull();
  });
});
