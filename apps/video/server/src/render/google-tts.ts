import { sleep } from '@forgestead/agent-core/platform/sleep.ts';

import type { SpeechEngine } from './speech.ts';
import { SpeechError } from './speech-error.ts';
import { countTtsChars, type TtsMeter } from './tts-usage.ts';
import { parseWav, type Pcm, SAMPLE_RATE } from './wav.ts';

/**
 * Google Cloud Text-to-Speech 엔진(REST `text:synthesize`, API 키). 기본 목소리는 Chirp 3 HD 한국어.
 * 결과는 LINEAR16(WAV 머리 포함) 24kHz 로 받아 PCM 으로 읽는다.
 *
 * - 요청 하나의 글은 5000바이트까지라 문장 단위로 나눠 부르고 이어 붙인다(`chunkText`).
 * - 부르기 전에 글자 수를 한도에 적는다(`TtsMeter`). 한도를 넘으면 부르지 않고 던진다. Google 이 4xx 로 거절하면 되돌리고,
 *   5xx 나 끊긴 요청은 과금됐는지 알 수 없어 쓴 것으로 둔다.
 * - 429 와 5xx 는 1, 2, 4초 기다려 세 번까지 다시 부른다. 401, 403 은 키나 API 사용 설정 문제라 바로 이유를 던진다.
 */

export const GOOGLE_TTS_URL = 'https://texttospeech.googleapis.com/v1/text:synthesize';
export const DEFAULT_GOOGLE_VOICE = 'ko-KR-Chirp3-HD-Charon';
/** 요청 하나의 글 상한(바이트). API 상한 5000 에서 여유를 둔다. */
export const CHUNK_BYTES = 4500;

export interface GoogleSpeechOptions {
  readonly apiKey: string;
  /** 목소리 이름(예: ko-KR-Chirp3-HD-Charon). 언어 코드는 이름 앞 두 마디다. */
  readonly voice: string;
  /** 말 빠르기(1.0 보통, 0.25~4.0). */
  readonly speakingRate: number;
  /** 한 달 글자 수 한도. 빠뜨리면 요금이 청구될 수 있어 꼭 받는다. */
  readonly meter: TtsMeter;
  /** 시험은 가짜를 넘긴다. */
  readonly fetch?: typeof fetch;
  /** 다시 부르기 전 기다림(시험은 0). */
  readonly retryBaseMs?: number;
}

/** 글을 문장 경계에서 `max` 바이트 아래 조각으로 나눈다. 한 문장이 넘치면 그 문장을 글자로 자른다. */
export function chunkText(text: string, max = CHUNK_BYTES): string[] {
  const bytes = (s: string) => Buffer.byteLength(s, 'utf8');
  const sentences = text.split(/(?<=[.!?。…])\s+/).filter((s) => s.trim() !== '');
  const out: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    const next = current === '' ? sentence : `${current} ${sentence}`;
    if (bytes(next) <= max) {
      current = next;
      continue;
    }
    if (current !== '') {
      out.push(current);
    }
    current = sentence;
    while (bytes(current) > max) {
      let cut = Math.floor(current.length / 2);
      while (bytes(current.slice(0, cut)) > max) {
        cut = Math.floor(cut * 0.8);
      }
      out.push(current.slice(0, cut));
      current = current.slice(cut);
    }
  }
  if (current !== '') {
    out.push(current);
  }
  return out;
}

export function googleSpeech(options: GoogleSpeechOptions): SpeechEngine {
  const doFetch = options.fetch ?? fetch;
  const languageCode = options.voice.split('-').slice(0, 2).join('-');
  const base = options.retryBaseMs ?? 1000;

  async function once(text: string, signal: AbortSignal): Promise<Pcm> {
    const chars = countTtsChars(text);
    for (let attempt = 0; ; attempt++) {
      const giveBack = options.meter.take(chars);
      const res = await doFetch(GOOGLE_TTS_URL, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': options.apiKey },
        body: JSON.stringify({
          input: { text },
          voice: { languageCode, name: options.voice },
          audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: SAMPLE_RATE, speakingRate: options.speakingRate },
        }),
      });
      if (res.ok) {
        const body = (await res.json()) as { audioContent?: string };
        if (typeof body.audioContent !== 'string') {
          throw new SpeechError('Google TTS 응답에 소리가 없습니다.');
        }
        return parseWav(new Uint8Array(Buffer.from(body.audioContent, 'base64')));
      }
      if (res.status < 500) {
        giveBack();
      }
      const detail = await errorMessage(res);
      if ((res.status === 429 || res.status >= 500) && attempt < 3 && !signal.aborted) {
        await sleep(base * 2 ** attempt, signal);
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        throw new SpeechError(
          `Google TTS 가 거절했습니다(${res.status}). 설정 화면의 목소리 키와 Cloud Text-to-Speech API 사용 설정을 확인하세요. ${detail}`,
        );
      }
      throw new SpeechError(`Google TTS 오류(${res.status}): ${detail}`);
    }
  }

  return {
    voiceKey: `google:${options.voice}:${options.speakingRate}`,
    require(texts) {
      options.meter.require(texts.flatMap((text) => chunkText(text)).reduce((n, chunk) => n + countTtsChars(chunk), 0));
    },
    async synthesize(text, signal) {
      const parts: Pcm[] = [];
      for (const chunk of chunkText(text)) {
        parts.push(await once(chunk, signal));
      }
      const rate = parts[0]?.sampleRate ?? SAMPLE_RATE;
      const samples = new Int16Array(parts.reduce((n, p) => n + p.samples.length, 0));
      let at = 0;
      for (const p of parts) {
        samples.set(p.samples, at);
        at += p.samples.length;
      }
      return { sampleRate: rate, samples };
    },
  };
}

/** 오류 응답의 사람이 읽을 이유(Google 오류 본문의 `error.message`). 키 값은 응답에 없다. */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    return body.error?.message?.slice(0, 300) ?? '';
  } catch {
    return '';
  }
}
