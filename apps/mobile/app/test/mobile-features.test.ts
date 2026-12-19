import { describe, expect, test } from 'bun:test';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { gateBlocked, gateFailure } from '../src/lib/auth-gate';
import { actionOutcome, actionPrompt, actionRequest, confirmItems, type DevOverview, type DevSession } from '../src/lib/dev-confirm';
import { cleartextAllowed } from '../src/lib/hub-address';
import { HubClient } from '../src/lib/hub-client';
import { easProjectId, notificationScreen } from '../src/lib/push-route';
import { parsePairingQr } from '../src/lib/qr';
import { HEADER_SIGNATURE, HEADER_TIME, HEADER_NONCE, newDeviceKey, signedText } from '../src/lib/signing';

const random = (n: number) => new Uint8Array(randomBytes(n));
const HEAD = 'a'.repeat(40);

function session(over: Partial<DevSession>): DevSession {
  return {
    id: 1,
    projectPath: 'acme/shop',
    issueNumber: 12,
    issueTitle: '버튼 고치기',
    state: 'DESIGN_WAIT',
    designText: '설계안',
    changeSummary: '변경 요약',
    prUrl: null,
    headSha: null,
    waitReason: null,
    waiting: true,
    ...over,
  };
}

describe('평문 HTTP 허브 주소', () => {
  test('Tailscale, 사설망, 이 기기, 링크 로컬, .local 만 받는다', () => {
    for (const host of ['100.64.1.2', '100.127.255.1', '10.0.0.5', '172.16.0.1', '172.31.9.9', '192.168.0.10', '127.0.0.1', '169.254.1.1', 'mac.local', '[fd7a:115c:a1e0::1]', 'fe80::1', '::1']) {
      expect(cleartextAllowed(host)).toBe(true);
    }
    for (const host of ['100.63.0.1', '100.128.0.1', '172.32.0.1', '8.8.8.8', '192.169.0.1', 'example.com', 'mac.ts.net', '2001:db8::1', '300.1.1.1', 'local']) {
      expect(cleartextAllowed(host)).toBe(false);
    }
  });

  test('QR 의 http 주소가 공용 주소면 거부하고, https 는 받는다', () => {
    const code = 'c'.repeat(43);
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'http://8.8.8.8:8801', code })).ok).toBe(false);
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'http://hub.example.com:8801', code })).ok).toBe(false);
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'https://hub.example.com:8801', code })).ok).toBe(true);
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'http://192.168.0.3:8801', code })).ok).toBe(true);
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'http://[fd7a:115c:a1e0::5]:8801', code })).ok).toBe(true);
  });
});

describe('dev 확인 대기', () => {
  const ov = (sessions: DevSession[], busyIds: number[] = []): DevOverview => ({ enabled: true, busyIds, sessions });

  test('기다리는 세션만, 단계에 맞는 버튼으로', () => {
    const items = confirmItems(
      ov(
        [
          session({ id: 1 }),
          session({ id: 2, state: 'REVIEW_WAIT' }),
          session({ id: 3, state: 'MERGE_WAIT', headSha: HEAD, waitReason: '사람 병합' }),
          session({ id: 4, state: 'MERGE_WAIT', headSha: 'short' }),
          session({ id: 5, state: 'FIXING', waiting: false }),
        ],
        [2],
      ),
    );
    expect(items.map((i) => [i.id, i.ref, i.stage, i.actions, i.busy, i.summary])).toEqual([
      [1, 'shop#12', '설계 확인', ['proceed', 'abort'], false, '설계안'],
      [2, 'shop#12', '변경 확인', ['proceed', 'abort'], true, '변경 요약'],
      [3, 'shop#12', '병합 확인', ['merge', 'abort'], false, '사람 병합'],
      [4, 'shop#12', '병합 확인', ['abort'], false, null],
    ]);
  });

  test('긴 설계안은 잘라 보인다', () => {
    const [item] = confirmItems(ov([session({ designText: 'x'.repeat(1000) })]));
    expect(item!.summary!.length).toBe(601);
  });

  test('진행과 중단은 답 길, 병합은 head 를 붙여 병합 길로', () => {
    const [design, merge] = confirmItems(ov([session({ id: 1 }), session({ id: 3, state: 'MERGE_WAIT', headSha: HEAD })]));
    expect(actionRequest(design!, 'proceed')).toEqual({ path: '/api/issues-reply', fields: { text: '진행', sessionId: 1 } });
    expect(actionRequest(design!, 'abort')).toEqual({ path: '/api/issues-reply', fields: { text: '중단', sessionId: 1 } });
    expect(actionRequest(merge!, 'merge')).toEqual({ path: '/api/issues-merge', fields: { sessionId: 3, sha: HEAD } });
    expect(actionPrompt(merge!, 'merge')).toBe('shop#12 병합 확인: 병합');
  });

  test('답이 받아들여졌는지는 dev 의 글로 가린다', () => {
    expect(actionOutcome('proceed', { result: 'shop#12 에 답변을 전달했습니다.' }).ok).toBe(true);
    expect(actionOutcome('proceed', { result: '지금은 답을 받지 않습니다.' })).toEqual({ ok: false, message: '지금은 답을 받지 않습니다.' });
    expect(actionOutcome('merge', { ok: true, result: '병합했습니다' }).ok).toBe(true);
    expect(actionOutcome('merge', { ok: false, result: 'head 가 바뀌었습니다' }).ok).toBe(false);
    expect(actionOutcome('abort', null)).toEqual({ ok: false, message: '알 수 없는 응답입니다.' });
  });
});

describe('본인 확인', () => {
  test('잠금이 없는 기기는 막고, 암호나 생체가 있으면 지난다', () => {
    expect(gateBlocked(0)).not.toBeNull();
    expect(gateBlocked(1)).toBeNull();
    expect(gateBlocked(3)).toBeNull();
  });

  test('취소는 말없이, 잠김과 실패는 안내한다', () => {
    expect(gateFailure('user_cancel')).toBeNull();
    expect(gateFailure('system_cancel')).toBeNull();
    expect(gateFailure('lockout')).toContain('잠겼습니다');
    expect(gateFailure('passcode_not_set')).toBe(gateBlocked(0));
    expect(gateFailure('authentication_failed')).toBe('본인 확인에 실패했습니다.');
  });
});

describe('푸시', () => {
  test('알림의 화면은 허브가 넣은 값만 연다', () => {
    expect(notificationScreen({ screen: 'confirm' })).toBe('/confirm');
    expect(notificationScreen({ screen: '/pair' })).toBeNull();
    expect(notificationScreen(null)).toBeNull();
  });

  test('EAS 프로젝트 id 는 EAS 값을 먼저, 없으면 app.json 의 extra 를 읽는다', () => {
    const id = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0';
    expect(easProjectId({ extra: { eas: { projectId: id } } }, null)).toBe(id);
    expect(easProjectId(null, { projectId: id })).toBe(id);
    expect(easProjectId({ extra: {} }, null)).toBeNull();
    expect(easProjectId({ extra: { eas: { projectId: 'not-an-id' } } }, null)).toBeNull();
  });
});

describe('폼 본문과 푸시 토큰 요청', () => {
  test('폼 본문으로 서명해 보내고, 허브가 같은 글로 서명을 확인한다', async () => {
    const key = newDeviceKey(random);
    const seen: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), init: init! });
      return Response.json({ result: '답변을 전달했습니다' });
    }) as typeof fetch;
    const client = new HubClient({ hub: 'http://100.64.1.2:8801', deviceId: 'd1', key }, { fetch: fakeFetch, now: Date.now, random });
    await client.form('dev', '/api/issues-reply', { text: '진행', sessionId: 3 });
    await client.registerPush('ExponentPushToken[abcdefghij]');

    const form = seen[0]!;
    const headers = form.init.headers as Record<string, string>;
    expect(form.url).toBe('http://100.64.1.2:8801/device/p/dev/api/issues-reply');
    expect(headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    const body = form.init.body as Uint8Array;
    expect(new TextDecoder().decode(body)).toBe('text=%EC%A7%84%ED%96%89&sessionId=3');
    const text = signedText('POST', '/device/p/dev/api/issues-reply', headers[HEADER_TIME]!, headers[HEADER_NONCE]!, body);
    const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.publicKey }, format: 'jwk' });
    expect(verify(null, Buffer.from(text, 'utf8'), pub, Buffer.from(headers[HEADER_SIGNATURE]!, 'base64url'))).toBe(true);

    const push = seen[1]!;
    expect(push.url).toBe('http://100.64.1.2:8801/device/push');
    expect(push.init.method).toBe('PUT');
    expect(JSON.parse(new TextDecoder().decode(push.init.body as Uint8Array))).toEqual({ token: 'ExponentPushToken[abcdefghij]' });
  });
});
