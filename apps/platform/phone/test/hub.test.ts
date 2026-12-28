import { describe, expect, test } from 'bun:test';

import * as hubSide from '../../server/src/mobile/devices/signature.ts';
import { type ClientDeps, HubClient, HubRequestError, okOrThrow, pair, wirePath } from '../src/lib/hub.ts';
import {
  fromBase64Url,
  HEADER_DEVICE,
  HEADER_NONCE,
  HEADER_SIGNATURE,
  HEADER_TIME,
  newDeviceKey,
  normalizeCode,
  signedText,
  signHeaders,
  toBase64Url,
  verifyCodeOf,
} from '../src/lib/signing.ts';

const bytes = (text: string) => new TextEncoder().encode(text);

/** 허브 코드로 서명을 확인한다 */
function hubAccepts(publicKey: string, method: string, path: string, headers: Record<string, string>, body: Uint8Array): boolean {
  const text = hubSide.signedText(method, path, headers[HEADER_TIME]!, headers[HEADER_NONCE]!, body);
  return hubSide.signatureMatches(hubSide.publicKeyOf(publicKey)!, text, headers[HEADER_SIGNATURE]!);
}

describe('서명은 허브와 같다', () => {
  test('서명할 글, 확인 숫자, 머리글 이름', async () => {
    const args = ['post', '/device/p/dev/api/x?a=1', '1700000000000', 'N'.repeat(22), bytes('{"a":1}')] as const;
    const text = await signedText(...args);
    expect(text).toBe(hubSide.signedText(...args));
    expect(text).toEndWith('015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862');
    expect(await verifyCodeOf('CODE1234', 'A'.repeat(43))).toBe(hubSide.verifyCodeOf('CODE1234', 'A'.repeat(43)));
    expect([HEADER_DEVICE, HEADER_TIME, HEADER_NONCE, HEADER_SIGNATURE].map((h) => h.toLowerCase())).toEqual([
      hubSide.HEADER_DEVICE,
      hubSide.HEADER_TIME,
      hubSide.HEADER_NONCE,
      hubSide.HEADER_SIGNATURE,
    ]);
  });

  test('브라우저 열쇠로 만든 서명을 허브가 받고, 본문이 바뀌면 받지 않는다', async () => {
    const key = await newDeviceKey();
    expect(hubSide.isPublicKeyText(key.publicKey)).toBe(true);
    expect(key.privateKey.extractable).toBe(false);
    const body = bytes('{"x":"한글"}');
    const h = await signHeaders(key, 'd1', { method: 'POST', pathWithQuery: '/device/p/dev/api/a', body }, 1_700_000_000_123.9);
    expect(h[HEADER_TIME]).toBe('1700000000123');
    expect(hubSide.isNonceText(h[HEADER_NONCE])).toBe(true);
    expect(hubAccepts(key.publicKey, 'POST', '/device/p/dev/api/a', h, body)).toBe(true);
    expect(hubAccepts(key.publicKey, 'POST', '/device/p/dev/api/a', h, bytes('{}'))).toBe(false);
  });

  test('base64url 은 Buffer 와 같다', () => {
    for (const n of [0, 1, 2, 3, 16, 32]) {
      const b = crypto.getRandomValues(new Uint8Array(n));
      expect(toBase64Url(b)).toBe(Buffer.from(b).toString('base64url'));
      expect(Buffer.from(fromBase64Url(toBase64Url(b))).equals(Buffer.from(b))).toBe(true);
    }
  });

  test('코드는 소문자와 구분 글자를 받아 준다', () => {
    expect(normalizeCode(' abcd-ef9h ')).toBe('ABCDEF9H');
  });
});

describe('보낼 경로', () => {
  test('허브가 URL 로 읽는 꼴과 같다', () => {
    for (const raw of ['/a/b?q=한 글', '/a?x="1"&y=<b>', "/a?q='x'", '/a/%2F?b=%20', '/a?q={1}|^`']) {
      const wire = wirePath(raw);
      const url = new URL(`http://h${wire}`);
      expect(url.pathname + url.search).toBe(wire);
    }
  });
  test('폴더를 거슬러 가거나 조각이 든 경로는 거부한다', () => {
    for (const raw of ['a', '/a/../b', '/./a', '/a/..', '/a#b']) {
      expect(() => wirePath(raw)).toThrow('보낼 수 없는');
    }
  });
});

interface Sent {
  readonly url: string;
  readonly init: RequestInit;
}

async function client(replies: readonly Response[], confirm: ClientDeps['confirm'] = () => Promise.resolve(false)) {
  const sent: Sent[] = [];
  const key = await newDeviceKey();
  const left = [...replies];
  const hub = new HubClient(
    { deviceId: 'd1', key, verifyCode: '000000' },
    {
      now: () => 1_700_000_000_000,
      confirm,
      fetch: (url, init) => {
        sent.push({ url, init });
        const next = left.shift();
        return next === undefined ? Promise.reject(new TypeError('끊김')) : Promise.resolve(next);
      },
    },
  );
  return { hub, sent, key };
}
const needs = (kind: string) => Response.json({ ok: false, result: '본인 확인이 필요합니다.', confirm: kind }, { status: 428 });

describe('허브 클라이언트', () => {
  test('폼은 빈 칸을 빼고, 보낸 바이트 그대로 서명한다', async () => {
    const { hub, sent, key } = await client([Response.json({ ok: true })]);
    await hub.form('dev', '/api/issues-reply', { id: 3, text: '진행 & 확인', model: null, skip: undefined });
    const { url, init } = sent[0]!;
    const body = init.body as Uint8Array;
    expect(new TextDecoder().decode(body)).toBe(new URLSearchParams({ id: '3', text: '진행 & 확인' }).toString());
    expect(url).toBe('/device/p/dev/api/issues-reply');
    expect(hubAccepts(key.publicKey, 'POST', url, init.headers as Record<string, string>, body)).toBe(true);
  });

  test('파일은 multipart 로, 받는 쪽이 같은 내용을 읽는다', async () => {
    const { hub, sent, key } = await client([Response.json({ ok: true })]);
    const form = new FormData();
    form.append('files', new File(['# 노트'], '노트.md', { type: 'text/markdown' }));
    await hub.upload('video', '/api/projects/1/briefs', form);
    const { url, init } = sent[0]!;
    const headers = init.headers as Record<string, string>;
    const got = await new Response(init.body, { headers }).formData();
    expect(await (got.get('files') as unknown as File).text()).toBe('# 노트');
    expect(hubAccepts(key.publicKey, 'POST', url, headers, init.body as Uint8Array)).toBe(true);
  });

  test('본인 확인을 요구하면 확인한 뒤 새 서명으로 한 번 다시 보낸다', async () => {
    const asked: string[] = [];
    const { hub, sent } = await client([needs('verify'), Response.json({ ok: true, n: 1 })], (_h, kind) => {
      asked.push(kind);
      return Promise.resolve(true);
    });
    expect(await hub.act<{ n: number }>('research', 'POST', '/api/x', { a: 1 })).toEqual({ ok: true, n: 1 } as never);
    expect(asked).toEqual(['verify']);
    const nonces = sent.map((s) => (s.init.headers as Record<string, string>)[HEADER_NONCE]);
    expect(new Set(nonces).size).toBe(2);
  });

  test('화면이 스스로 보낸 요청은 본인 확인을 묻지 않는다', async () => {
    let asked = 0;
    const { hub, sent } = await client([needs('verify')], () => {
      asked++;
      return Promise.resolve(true);
    });
    await expect(hub.ask('research', '/api/x')).rejects.toThrow('본인 확인이 필요합니다.');
    expect([asked, sent.length]).toEqual([0, 1]);
  });

  test('확인을 그만두거나 다시 거부되면 되풀이하지 않는다', async () => {
    const no = await client([needs('register')]);
    await expect(no.hub.act('video', 'POST', '/api/x')).rejects.toThrow('보내지 않았습니다');
    const again = await client([needs('verify'), needs('verify')], () => Promise.resolve(true));
    await expect(again.hub.act('video', 'POST', '/api/x')).rejects.toThrow('본인 확인이 필요합니다.');
    expect(again.sent).toHaveLength(2);
  });

  test('오류 글: 제품의 이유, 글이 아닌 답, 닿지 않음', async () => {
    const { hub } = await client([
      Response.json({ ok: false, result: '지금은 안 됩니다.' }, { status: 409 }),
      new Response('<html>', { status: 502 }),
    ]);
    await expect(hub.get('dev', '/api/a')).rejects.toThrow('지금은 안 됩니다.');
    await expect(hub.get('dev', '/api/a')).rejects.toThrow('502');
    await expect(hub.get('dev', '/api/a')).rejects.toThrow('연결할 수 없습니다');
    expect(() => okOrThrow({ ok: false, result: '거부' })).toThrow(new HubRequestError(200, '거부'));
  });

  test('등록 요청은 서명 없이 JSON 으로 보낸다', async () => {
    const sent: Sent[] = [];
    const answer = { deviceId: 'd1', status: 'pending' };
    const got = await pair(
      (url, init) => {
        sent.push({ url, init });
        return Promise.resolve(Response.json(answer));
      },
      { code: 'ABCDEFGH', name: '폰', os: 'ios', publicKey: 'A'.repeat(43) } as never,
    );
    expect(got).toEqual(answer as never);
    expect(sent[0]!.url).toBe('/device/pair');
    expect(sent[0]!.init.headers).toEqual({ 'Content-Type': 'application/json' });
  });
});
