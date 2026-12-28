import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { TTS_LIMIT_MAX } from '../api/tts.ts';
import type { Services } from '../boot/services.ts';
import { googleSpeech } from '../render/google-tts.ts';
import { SpeechError } from '../render/speech-error.ts';
import { TransitionError } from '../stage/machine.ts';
import { jsonBody } from './respond.ts';

/** 넣는 값의 길이 한계(Google 의 키, ID, 비밀은 100자 안팎). */
const VALUE_MAX = 500;
const value = z.string().max(VALUE_MAX).nullable().optional();
const PATCH = z.object({ ttsKey: value, clientId: value, clientSecret: value });

const chars = z.number().int().min(0).max(TTS_LIMIT_MAX);
const TTS_PATCH = z.object({ limit: chars.nullable().optional(), reported: chars.optional() });

/** 목소리 시험에 읽는 글. */
export const TTS_TEST_TEXT = '안녕하세요. 강의 영상 목소리 시험입니다.';

/**
 * 설정 화면의 Google 값(목소리 키, 유튜브 OAuth 클라이언트). 비밀 값은 응답에 싣지 않는다.
 * 바꾸기와 시험은 화면에서 보낸 요청만 받는다(core `fromPage`).
 */
export function settingsRoutes(s: Services): (app: Hono) => void {
  const pageOnly = (req: Request) => {
    if (!fromPage(req)) {
      throw new TransitionError('이 요청은 화면에서만 보낼 수 있습니다.');
    }
  };
  return (app) => {
    app.get('/api/settings/google', (c) => c.json(s.google.view()));
    app.put('/api/settings/google', async (c) => {
      pageOnly(c.req.raw);
      return c.json(s.google.update(await jsonBody(c.req.raw, PATCH)));
    });
    // 목소리의 한 달 글자 수와 한도
    app.get('/api/settings/tts', (c) => c.json(s.ttsUsage.view(s.google.tts().voice)));
    app.put('/api/settings/tts', async (c) => {
      pageOnly(c.req.raw);
      return c.json(s.ttsUsage.update(s.google.tts().voice, await jsonBody(c.req.raw, TTS_PATCH)));
    });
    // 자동으로 이어지는 작업의 시간대와 하루 한도
    app.get('/api/settings/auto', (c) => c.json(s.limit.view()));
    app.put('/api/settings/auto', async (c) => {
      pageOnly(c.req.raw);
      return c.json(s.saveLimits(await jsonBody(c.req.raw, z.unknown())));
    });
    // 목소리 키 시험: 짧은 글 하나를 읽어 본다(키 값은 돌려주지 않는다)
    app.post('/api/settings/google/test-tts', async (c) => {
      pageOnly(c.req.raw);
      const tts = s.google.tts();
      if (tts.googleKey === null) {
        throw new TransitionError('목소리 키가 없습니다. 먼저 넣으세요.');
      }
      const engine = googleSpeech({
        apiKey: tts.googleKey,
        voice: tts.voice,
        speakingRate: tts.rate,
        meter: s.ttsUsage.meter(tts.voice),
        fetch: s.fetch as typeof fetch,
        retryBaseMs: 0,
      });
      let pcm;
      try {
        pcm = await engine.synthesize(TTS_TEST_TEXT, c.req.raw.signal);
      } catch (err) {
        // 거절 이유(키, API 사용 설정)를 화면에 그대로 보인다
        throw err instanceof SpeechError ? new TransitionError(err.message) : err;
      }
      return c.json({ ok: true, voice: tts.voice, seconds: Math.round((pcm.samples.length / pcm.sampleRate) * 10) / 10 });
    });
  };
}
