import { describe, expect, test } from 'bun:test';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { HubClient, HubRequestError, pair, wirePath } from '../src/lib/hub-client';
import { parsePairingQr } from '../src/lib/qr';
import {
  HEADER_DEVICE,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIME,
  fromBase64Url,
  newDeviceKey,
  signHeaders,
  signedText,
  toBase64Url,
  verifyCodeOf,
} from '../src/lib/signing';

const random = (n: number) => new Uint8Array(randomBytes(n));

/** 허브 쪽 확인을 node:crypto 로 흉내 낸다(허브 `signature.ts` 와 같은 방식) */
function hubAccepts(publicKey: string, text: string, signature: string): boolean {
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' });
  return verify(null, Buffer.from(text, 'utf8'), key, Buffer.from(signature, 'base64url'));
}

describe('서명(허브와 같은 글)', () => {
  test('서명할 글과 확인 숫자가 허브의 값과 같다', () => {
    // 허브 hub/src/devices/signature.ts 로 만든 값
    expect(signedText('post', '/device/p/dev/api/x?a=1', '1700000000000', 'N'.repeat(22), new TextEncoder().encode('{"a":1}'))).toBe(
      'FSH1\nPOST\n/device/p/dev/api/x?a=1\n1700000000000\nNNNNNNNNNNNNNNNNNNNNNN\n015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862',
    );
    expect(verifyCodeOf('code-123', 'A'.repeat(43))).toBe('354312');
  });

  test('base64url 은 Buffer 와 같다', () => {
    for (const n of [0, 1, 2, 3, 16, 32, 64]) {
      const b = random(n);
      expect(toBase64Url(b)).toBe(Buffer.from(b).toString('base64url'));
      expect(Buffer.from(fromBase64Url(toBase64Url(b))).equals(Buffer.from(b))).toBe(true);
    }
  });

  test('만든 서명을 허브 방식(node:crypto)이 받아 준다', () => {
    const key = newDeviceKey(random);
    expect(key.publicKey).toHaveLength(43);
    const body = new TextEncoder().encode('{"x":"한글"}');
    const h = signHeaders(key, 'dev1', { method: 'POST', pathWithQuery: '/device/p/dev/api/a', body }, 1_700_000_000_123, random);
    expect(h[HEADER_DEVICE]).toBe('dev1');
    expect(h[HEADER_TIME]).toBe('1700000000123');
    expect(h[HEADER_NONCE]).toHaveLength(22);
    const text = signedText('POST', '/device/p/dev/api/a', h[HEADER_TIME]!, h[HEADER_NONCE]!, body);
    expect(hubAccepts(key.publicKey, text, h[HEADER_SIGNATURE]!)).toBe(true);
    expect(hubAccepts(key.publicKey, text.replace('/a', '/b'), h[HEADER_SIGNATURE]!)).toBe(false);
  });
});

describe('QR', () => {
  const code = 'c'.repeat(43);
  test('허브 주소와 코드를 읽는다', () => {
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'http://100.64.1.2:8801', code }))).toEqual({
      ok: true,
      target: { hub: 'http://100.64.1.2:8801', code },
    });
    expect(parsePairingQr(JSON.stringify({ v: 1, hub: 'https://[fd7a::1]:8801/', code })).ok).toBe(true);
  });

  test('다른 QR 과 잘못된 주소는 거부한다', () => {
    for (const bad of [
      'hello',
      JSON.stringify({ v: 2, hub: 'http://a:1', code }),
      JSON.stringify({ v: 1, hub: null, code }),
      JSON.stringify({ v: 1, hub: 'ftp://a:1', code }),
      JSON.stringify({ v: 1, hub: 'http://u:p@a:1', code }),
      JSON.stringify({ v: 1, hub: 'http://a:1/path', code }),
      JSON.stringify({ v: 1, hub: 'http://a:1', code: 'short' }),
    ]) {
      expect(parsePairingQr(bad).ok).toBe(false);
    }
  });
});

describe('허브 클라이언트', () => {
  test('보낸 경로 그대로 서명하고, 오류 글을 허브의 result 로 알린다', async () => {
    const key = newDeviceKey(random);
    const seen: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const body = init?.body === undefined ? '' : new TextDecoder().decode(init.body as Uint8Array);
      seen.push({ url: String(input), headers, body });
      const path = new URL(String(input)).pathname + new URL(String(input)).search;
      const text = signedText(init?.method ?? 'GET', path, headers[HEADER_TIME]!, headers[HEADER_NONCE]!, new TextEncoder().encode(body));
      if (!hubAccepts(key.publicKey, text, headers[HEADER_SIGNATURE]!)) {
        return Response.json({ ok: false, result: '기기 인증에 실패했습니다.' }, { status: 401 });
      }
      if (path.startsWith('/device/p/')) {
        return Response.json({ ok: false, result: '개발 플랫폼이 떠 있지 않습니다.' }, { status: 502 });
      }
      return Response.json({ platforms: [{ id: 'dev', name: 'Dev Agent', label: '개발', running: true, version: '3.0.0' }] });
    }) as typeof fetch;
    const client = new HubClient({ hub: 'http://100.64.1.2:8801', deviceId: 'd1', key }, { fetch: fakeFetch, now: Date.now, random });
    expect((await client.platforms())[0]?.label).toBe('개발');
    const failed = await client.call('dev', 'POST', '/api/issues-start?x=1', { n: 1 }).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(HubRequestError);
    expect((failed as HubRequestError).status).toBe(502);
    expect((failed as HubRequestError).message).toBe('개발 플랫폼이 떠 있지 않습니다.');
    expect(seen[1]?.url).toBe('http://100.64.1.2:8801/device/p/dev/api/issues-start?x=1');
    expect(seen[1]?.headers['Content-Type']).toBe('application/json');
  });

  test('보낼 경로는 허브가 URL 로 읽는 꼴과 같다(한글, 공백 쿼리)', () => {
    for (const raw of ['/device/p/research/api/search?q=한글 검색', '/device/p/dev/api/x?a="b"&c=<d>', '/device/p/dev/api/x?e=%2F&f=😀']) {
      const u = new URL(`http://h:1${raw}`);
      expect(wirePath(raw)).toBe(`${u.pathname}${u.search}`);
    }
    expect(() => wirePath('/device/p/dev/api/../x')).toThrow();
    expect(() => wirePath('/device/p/dev/api/x#y')).toThrow();
  });

  test('페어링 요청은 서명 없이 JSON 으로 보낸다', async () => {
    let sent: RequestInit | undefined;
    const fakeFetch = (async (_: RequestInfo | URL, init?: RequestInit) => {
      sent = init;
      return Response.json({ deviceId: 'd1', verifyCode: '123456' }, { status: 201 });
    }) as typeof fetch;
    const res = await pair({ fetch: fakeFetch, now: Date.now, random }, 'http://h:1', {
      code: 'c',
      name: '폰',
      os: 'ios',
      publicKey: 'k',
    });
    expect(res.deviceId).toBe('d1');
    expect(JSON.parse(String(sent?.body))).toEqual({ code: 'c', name: '폰', os: 'ios', publicKey: 'k' });
  });
});
