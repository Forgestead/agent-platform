import { fromPage } from '@forgestead/agent-core/http/access-control.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import type { Hono } from 'hono';
import { z } from 'zod';

import { checkSpeechRate } from '../api/limits.ts';
import { CHARS_PER_SECOND } from '../api/reading.ts';
import type { VoicesView } from '../api/voices.ts';
import type { Services } from '../boot/services.ts';
import { cleanMusic, cleanVoice } from '../project/project-service.ts';
import { musicSample } from '../render/music.ts';
import { SpeechError } from '../render/speech-error.ts';
import { MIX_RATE } from '../render/synth.ts';
import { encodeStereo } from '../render/wav.ts';
import { TransitionError } from '../stage/machine.ts';
import { jsonBody } from './respond.ts';

const SAMPLE = z.object({ voice: z.string().nullable(), speechRate: z.number().nullable() });

/** 프로젝트에서 고를 목소리와 음악, 그 샘플. 음악은 이 PC 가 만들고, 목소리 샘플은 무료 한도를 쓰므로 화면에서 보낸 요청만 받는다. */
export function voiceRoutes(s: Services): (app: Hono) => void {
  return (app) => {
    app.get('/api/voices', (c) => {
      const tts = s.google.tts();
      return c.json({ ready: tts.googleKey !== null, fallback: tts.voice } satisfies VoicesView);
    });

    app.get('/api/music/:name/sample', (c) => {
      const { left, right } = musicSample(cleanMusic(c.req.param('name')));
      return c.body(new Uint8Array(encodeStereo(left, right, MIX_RATE)), 200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' });
    });

    app.post('/api/voices/sample', async (c) => {
      if (!fromPage(c.req.raw)) {
        throw new TransitionError('이 요청은 화면에서만 보낼 수 있습니다.');
      }
      const { voice, speechRate } = await jsonBody(c.req.raw, SAMPLE);
      const rate = checkSpeechRate(speechRate ?? CHARS_PER_SECOND);
      if (!rate.ok) {
        throw new InputError(rate.reason);
      }
      const engine = s.speech(rate.rate, cleanVoice(voice));
      if (s.google.tts().googleKey === null) {
        throw new TransitionError('목소리 키가 없어 샘플을 들을 수 없습니다. 「설정」의 「AI 목소리」에서 키를 넣으세요.');
      }
      try {
        const wav = await s.voiceSamples.get(engine);
        return c.body(new Uint8Array(wav), 200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' });
      } catch (err) {
        throw err instanceof SpeechError ? new TransitionError(err.message) : err;
      }
    });
  };
}
