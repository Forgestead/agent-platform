import { CHARS_PER_SECOND, countChars } from '../api/reading.ts';
import type { TtsConfig } from '../config/config.ts';
import { googleSpeech } from './google-tts.ts';
import type { TtsMeter } from './tts-usage.ts';
import { type Pcm, SAMPLE_RATE, silence } from './wav.ts';

/**
 * 음성 엔진(포트). 박자 하나의 내레이션을 PCM 으로 바꾼다. 실제 엔진(클라우드 TTS)은 키가 필요하고,
 * 시험과 시연은 `silentSpeech` 를 쓴다. 렌더링은 엔진이 돌려준 PCM 의 길이로 박자 길이를 정한다.
 */
export interface SpeechEngine {
  /** 캐시 열쇠에 들어가는 이름(엔진과 목소리, 속도). 바뀌면 음성을 다시 만든다. */
  readonly voiceKey: string;
  synthesize(text: string, signal: AbortSignal): Promise<Pcm>;
  /** 이 글들을 모두 읽을 수 있는지 먼저 본다. 한도가 모자라면 던진다(반만 읽고 멈추지 않게). */
  require?(texts: readonly string[]): void;
}

/** 소리 없는 가짜 엔진: 읽는 시간(공백 뺀 글자 / 초당 글자)만큼의 정적. 최소 0.8초. */
export function silentSpeech(charsPerSec: number = CHARS_PER_SECOND): SpeechEngine {
  return {
    voiceKey: `silent:${charsPerSec}`,
    synthesize(text) {
      return Promise.resolve(silence(Math.max(0.8, countChars(text) / charsPerSec), SAMPLE_RATE));
    },
  };
}

/** 설정으로 고른 음성 엔진: Google 키가 있으면 Google TTS, 없으면 소리 없는 엔진. */
export function speechFor(
  tts: TtsConfig,
  charsPerSec: number,
  google: { readonly meter: TtsMeter; readonly fetch?: typeof fetch },
): SpeechEngine {
  return tts.googleKey === null
    ? silentSpeech(charsPerSec)
    : googleSpeech({ apiKey: tts.googleKey, voice: tts.voice, speakingRate: tts.rate, ...google });
}
