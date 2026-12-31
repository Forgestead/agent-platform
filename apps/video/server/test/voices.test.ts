import { afterEach, describe, expect, test } from 'bun:test';

import type { ProjectDetail } from '../src/api/types.ts';
import { VOICE_SAMPLE_TEXT, VOICES, type VoicesView } from '../src/api/voices.ts';
import { countTtsChars } from '../src/render/tts-usage.ts';
import { encodeWav, parseWav } from '../src/render/wav.ts';
import { fakeGoogle } from './support/fake-google.ts';
import { type Harness, harness } from './support/harness.ts';
import { BASE, client } from './support/http.ts';

let h: Harness;
afterEach(async () => {
  await h?.close();
});

const PUCK = 'ko-KR-Chirp3-HD-Puck';
const TTS = 'https://texttospeech.googleapis.com/';

function voiceGoogle() {
  return fakeGoogle([
    (c) =>
      c.url.startsWith(TTS)
        ? Response.json({
            audioContent: Buffer.from(encodeWav({ sampleRate: 24_000, samples: new Int16Array(2400) })).toString('base64'),
          })
        : undefined,
  ]);
}

describe('프로젝트의 AI 목소리', () => {
  test('만들 때와 설정에서 고르고, 목록에 없는 이름은 받지 않는다', async () => {
    h = harness();
    const c = client(h);
    const made = (await (await c.json('POST', '/api/projects', { name: '소리', voice: PUCK })).json()) as ProjectDetail;
    expect(made.project.voice).toBe(PUCK);
    const path = `/api/projects/${made.project.id}`;
    const patched = (await (await c.json('PATCH', path, { voice: null })).json()) as ProjectDetail;
    expect(patched.project.voice).toBeNull();
    expect((await c.json('PATCH', path, { voice: 'ko-KR-Chirp3-HD-없음' })).status).toBe(400);
  });

  test('프로젝트의 목소리와 속도로 읽고, 고르지 않았으면 설정의 기본 목소리다', () => {
    h = harness({ env: { VIDEO_AGENT_GOOGLE_TTS_KEY: 'k' } });
    expect(h.speech(8.5, PUCK).voiceKey).toBe(`google:${PUCK}:1.42`);
    expect(h.speech(6, null).voiceKey).toBe('google:ko-KR-Chirp3-HD-Charon:1');
  });
});

describe('목소리 샘플', () => {
  test('한 번 만든 샘플은 다시 써서 글자 수를 한 번만 센다', async () => {
    const google = voiceGoogle();
    h = harness({ fetch: google.fetch, env: { VIDEO_AGENT_GOOGLE_TTS_KEY: 'k' } });
    const c = client(h);
    expect((await (await c.get('/api/voices')).json()) as VoicesView).toEqual({ ready: true, fallback: 'ko-KR-Chirp3-HD-Charon' });
    const ask = (speechRate: number | null) => c.json('POST', '/api/voices/sample', { voice: PUCK, speechRate });
    const both = await Promise.all([ask(null), ask(null)]);
    for (const res of [...both, await ask(7)]) {
      expect(res.headers.get('content-type')).toBe('audio/wav');
      expect(parseWav(new Uint8Array(await res.arrayBuffer())).samples.length).toBe(2400);
    }
    const calls = () => google.find((x) => x.url.startsWith(TTS)).length;
    expect(calls()).toBe(1);
    expect(h.ttsUsage.view(PUCK).usedChars).toBe(countTtsChars(VOICE_SAMPLE_TEXT));
    await ask(8.5);
    expect(calls()).toBe(2);
  });

  test('키가 없거나 한도가 모자라거나 화면 요청이 아니면 이유를 알리고 부르지 않는다', async () => {
    const google = voiceGoogle();
    h = harness({ fetch: google.fetch });
    const c = client(h);
    const body = { voice: PUCK, speechRate: null };
    const none = await c.json('POST', '/api/voices/sample', body);
    expect(none.status).toBe(409);
    expect(((await none.json()) as { result: string }).result).toContain('목소리 키가 없어');

    h.google.update({ ttsKey: 'k' });
    h.ttsUsage.update(PUCK, { limit: 10 });
    const over = await c.json('POST', '/api/voices/sample', body);
    expect(over.status).toBe(409);
    expect(((await over.json()) as { result: string }).result).toContain('한도가 부족');

    const outside = await c.handler(
      new Request(`${BASE}/api/voices/sample`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
    expect(outside.status).toBe(409);
    expect((await c.json('POST', '/api/voices/sample', { ...body, voice: 'x' })).status).toBe(400);
    expect(google.find((x) => x.url.startsWith(TTS))).toHaveLength(0);
  });

  test('목록의 목소리는 모두 무료 한도가 있는 종류다', () => {
    h = harness();
    for (const v of VOICES) {
      expect(h.ttsUsage.view(v.name).freeChars).toBe(1_000_000);
    }
  });
});
