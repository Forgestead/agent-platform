import { afterEach, describe, expect, test } from 'bun:test';

import type { GoogleSettingsView } from '../src/api/lecture.ts';
import { encodeWav } from '../src/render/wav.ts';
import { fakeGoogle, type GoogleRoute } from './support/fake-google.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const ttsOk: GoogleRoute = (c) =>
  c.url.startsWith('https://texttospeech.googleapis.com/')
    ? Response.json({
        audioContent: Buffer.from(encodeWav({ sampleRate: 24_000, samples: new Int16Array(36_000) })).toString('base64'),
      })
    : undefined;

describe('설정 화면의 Google 값', () => {
  test('넣은 비밀 값은 응답에 다시 싣지 않고 출처만 알리며, 지우면 없음으로 돌아간다', async () => {
    h = harness({ fetch: fakeGoogle().fetch });
    const c = client(h);
    const empty = (await (await c.get('/api/settings/google')).json()) as GoogleSettingsView;
    expect(empty).toEqual({ ttsKey: null, clientId: null, clientIdSource: null, clientSecret: null });

    const res = await c.json('PUT', '/api/settings/google', {
      ttsKey: ' AIza-secret-1 ',
      clientId: 'cid.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-secret-2',
    });
    const text = await res.text();
    expect(text).not.toContain('secret');
    expect(JSON.parse(text)).toEqual({
      ttsKey: 'screen',
      clientId: 'cid.apps.googleusercontent.com',
      clientIdSource: 'screen',
      clientSecret: 'screen',
    });
    expect(h.google.tts().googleKey).toBe('AIza-secret-1');
    expect(h.youtube.status().configured).toBe(true);

    const cleared = await c.json('PUT', '/api/settings/google', { ttsKey: null, clientSecret: '' });
    expect(((await cleared.json()) as GoogleSettingsView).ttsKey).toBeNull();
    expect(h.youtube.status().configured).toBe(false);
  });

  test('화면 값이 .env 보다 먼저고, 없으면 .env 값을 쓴다', async () => {
    h = harness({
      fetch: fakeGoogle().fetch,
      env: { VIDEO_AGENT_GOOGLE_TTS_KEY: 'env-key', VIDEO_AGENT_GOOGLE_CLIENT_ID: 'env-id', VIDEO_AGENT_GOOGLE_CLIENT_SECRET: 'env-s' },
    });
    expect(h.google.view()).toEqual({ ttsKey: 'env', clientId: 'env-id', clientIdSource: 'env', clientSecret: 'env' });
    h.google.update({ ttsKey: 'screen-key' });
    expect(h.google.tts().googleKey).toBe('screen-key');
    expect(h.google.youtube()).toEqual({ clientId: 'env-id', clientSecret: 'env-s' });
  });

  test('클라이언트를 바꾸면 옛 클라이언트로 받은 유튜브 연결을 지운다', async () => {
    h = harness({ fetch: fakeGoogle().fetch });
    h.google.update({ clientId: 'a', clientSecret: 'b' });
    const state = new URL(h.youtube.startConnect()).searchParams.get('state')!;
    await h.youtube.finishConnect('code', state);
    expect(h.youtube.status().connected).toBe(true);
    h.google.update({ ttsKey: 'k' });
    expect(h.youtube.status().connected).toBe(true);
    h.google.update({ clientSecret: 'c' });
    expect(h.youtube.status().connected).toBe(false);
  });

  test('바꾸기와 시험은 화면 요청만 받고, 시험은 화면에서 넣은 키로 읽어 본다', async () => {
    const google = fakeGoogle([ttsOk]);
    h = harness({ fetch: google.fetch });
    const c = client(h);
    const noPage = await c.handler(
      new Request(`${BASE}/api/settings/google`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttsKey: 'x' }),
      }),
    );
    expect(noPage.status).toBe(409);

    const none = await c.json('POST', '/api/settings/google/test-tts');
    expect(none.status).toBe(409);

    await c.json('PUT', '/api/settings/google', { ttsKey: 'screen-key' });
    const ok = await c.json('POST', '/api/settings/google/test-tts');
    expect(await ok.json()).toEqual({ ok: true, voice: 'ko-KR-Chirp3-HD-Charon', seconds: 1.5 });
    expect(google.find((x) => x.url.startsWith('https://texttospeech'))[0]!.headers.get('x-goog-api-key')).toBe('screen-key');
  });

  test('키가 거절되면 이유를 화면에 보인다', async () => {
    h = harness({
      fetch: fakeGoogle([
        (c) =>
          c.url.startsWith('https://texttospeech')
            ? Response.json({ error: { message: 'API key not valid' } }, { status: 400 })
            : undefined,
      ]).fetch,
    });
    const c = client(h);
    await c.json('PUT', '/api/settings/google', { ttsKey: 'bad' });
    const res = await c.json('POST', '/api/settings/google/test-tts');
    expect(res.status).toBe(409);
    expect(((await res.json()) as { result: string }).result).toContain('Google TTS');
  });
});
