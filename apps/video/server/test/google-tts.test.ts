import { secretKeys } from '@forgestead/agent-core/platform/child-env.ts';
import { describe, expect, test } from 'bun:test';

import { loadConfig } from '../src/config/config.ts';
import { chunkText, DEFAULT_GOOGLE_VOICE, GOOGLE_TTS_URL, googleSpeech } from '../src/render/google-tts.ts';
import { googleRate, speechFor } from '../src/render/speech.ts';
import type { TtsMeter } from '../src/render/tts-usage.ts';
import { encodeWav, pcmSeconds } from '../src/render/wav.ts';

const signal = new AbortController().signal;

/** 한도가 없는 것처럼 둔다(한도는 `tts-usage.test.ts`). */
const FREE: TtsMeter = { require: () => {}, take: () => () => {} };

/** 1초짜리 WAV 를 base64 로 담은 Google 응답. */
function okResponse(seconds = 1): Response {
  const wav = encodeWav({ sampleRate: 24_000, samples: new Int16Array(24_000 * seconds) });
  return Response.json({ audioContent: Buffer.from(wav).toString('base64') });
}

describe('Google TTS 엔진', () => {
  test('키는 머리글로, 목소리와 언어, LINEAR16 24kHz, 빠르기를 보내고 WAV 를 PCM 으로 읽는다', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const engine = googleSpeech({
      meter: FREE,
      apiKey: 'k-123',
      voice: 'ko-KR-Chirp3-HD-Kore',
      speakingRate: 1.1,
      fetch: ((url: string, init: RequestInit) => {
        seen.push({ url, init });
        return Promise.resolve(okResponse());
      }) as typeof fetch,
    });
    const pcm = await engine.synthesize('안녕하세요. 반갑습니다.', signal);
    expect(pcmSeconds(pcm)).toBe(1);
    expect(seen[0]!.url).toBe(GOOGLE_TTS_URL);
    expect((seen[0]!.init.headers as Record<string, string>)['X-Goog-Api-Key']).toBe('k-123');
    expect(JSON.parse(seen[0]!.init.body as string)).toEqual({
      input: { text: '안녕하세요. 반갑습니다.' },
      voice: { languageCode: 'ko-KR', name: 'ko-KR-Chirp3-HD-Kore' },
      audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: 24_000, speakingRate: 1.1 },
    });
    expect(engine.voiceKey).toBe('google:ko-KR-Chirp3-HD-Kore:1.1');
  });

  test('429, 5xx 는 다시 부르고, 403 은 키와 API 설정을 알려 주며 던진다', async () => {
    const statuses = [503, 429, 200];
    const engine = googleSpeech({
      meter: FREE,
      apiKey: 'k',
      voice: DEFAULT_GOOGLE_VOICE,
      speakingRate: 1,
      retryBaseMs: 0,
      fetch: (() => {
        const s = statuses.shift()!;
        return Promise.resolve(s === 200 ? okResponse() : Response.json({ error: { message: '잠시' } }, { status: s }));
      }) as unknown as typeof fetch,
    });
    expect(pcmSeconds(await engine.synthesize('말', signal))).toBe(1);

    const denied = googleSpeech({
      meter: FREE,
      apiKey: 'k',
      voice: DEFAULT_GOOGLE_VOICE,
      speakingRate: 1,
      fetch: (() => Promise.resolve(Response.json({ error: { message: 'API disabled' } }, { status: 403 }))) as unknown as typeof fetch,
    });
    expect(denied.synthesize('말', signal)).rejects.toThrow('설정 화면의 목소리 키');
  });

  test('긴 글은 문장 경계에서 바이트 상한 아래로 나눠 부르고 이어 붙인다', async () => {
    const parts = chunkText('가나다라. '.repeat(400), 1000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => Buffer.byteLength(p) <= 1000)).toBe(true);
    expect(chunkText('가'.repeat(2000), 1000).every((p) => Buffer.byteLength(p) <= 1000)).toBe(true);
    let calls = 0;
    const engine = googleSpeech({
      meter: FREE,
      apiKey: 'k',
      voice: DEFAULT_GOOGLE_VOICE,
      speakingRate: 1,
      fetch: (() => {
        calls++;
        return Promise.resolve(okResponse());
      }) as unknown as typeof fetch,
    });
    const pcm = await engine.synthesize('가나다라. '.repeat(1000), signal);
    expect(calls).toBeGreaterThan(1);
    expect(pcmSeconds(pcm)).toBe(calls);
  });

  test('프로젝트의 말하기 속도가 Google 의 빠르기가 되고, 받는 범위를 넘지 않는다', () => {
    expect([6, 7, 8.5].map((n) => googleRate(n, 1))).toEqual([1, 1.17, 1.42]);
    expect(googleRate(7, 0.9)).toBe(1.05);
    expect([googleRate(12, 4), googleRate(4, 0.25)]).toEqual([4, 0.25]);
  });

  test('설정: 키가 있으면 Google, 없으면 소리 없는 엔진. 키는 자식 환경에서 빠진다', () => {
    const none = loadConfig({}, new Map(), '/tmp');
    expect(none.tts).toEqual({ googleKey: null, voice: DEFAULT_GOOGLE_VOICE, rate: 1 });
    expect(speechFor(none.tts, 7, { meter: FREE }).voiceKey).toBe('silent:7');
    const set = loadConfig(
      { VIDEO_AGENT_GOOGLE_TTS_KEY: 'k', VIDEO_AGENT_TTS_VOICE: 'ko-KR-Chirp3-HD-Kore', VIDEO_AGENT_TTS_RATE: '9' },
      new Map(),
      '/tmp',
    );
    expect(set.tts.rate).toBe(1);
    expect(speechFor(set.tts, 7, { meter: FREE }).voiceKey).toBe('google:ko-KR-Chirp3-HD-Kore:1.17');
    expect(secretKeys().map((k) => k.toLowerCase())).toContain('video_agent_google_tts_key');
  });
});
