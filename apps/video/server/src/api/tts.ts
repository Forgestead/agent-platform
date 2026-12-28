/**
 * AI 목소리(Google Cloud Text-to-Speech)의 한 달 글자 수와 한도. 화면도 읽으므로 아무것도 가져오지 않는다.
 * 무료 한도는 https://cloud.google.com/text-to-speech/pricing 의 값이다(2026-10 확인).
 */

/** 무료 한도를 함께 쓰는 목소리 묶음. 요금표에서 같은 SKU 인 종류(WaveNet 과 Standard)는 하나로 센다. */
export type TtsTier = 'chirp3-hd' | 'neural2' | 'studio' | 'wavenet-standard' | 'other';

export interface TtsTierInfo {
  readonly label: string;
  /** 매달 무료 글자 수. */
  readonly freeChars: number;
}

export const TTS_TIERS: Readonly<Record<TtsTier, TtsTierInfo>> = {
  'chirp3-hd': { label: 'Chirp 3 HD', freeChars: 1_000_000 },
  neural2: { label: 'Neural2', freeChars: 1_000_000 },
  studio: { label: 'Studio', freeChars: 1_000_000 },
  'wavenet-standard': { label: 'WaveNet, Standard', freeChars: 4_000_000 },
  // 요금표에서 무료 한도를 확인하지 못한 목소리. 한도를 직접 정하기 전에는 쓰지 않는다
  other: { label: '무료 한도가 없는 종류', freeChars: 0 },
};

/** 한도의 기본값은 무료 한도의 이만큼이다. 나머지는 세는 방식의 차이와 다른 곳에서 쓴 양에 대비한 여유다. */
export const TTS_DEFAULT_SHARE = 0.9;
export const TTS_LIMIT_MAX = 100_000_000;

export interface TtsUsageView {
  /** 목소리 이름(예: `ko-KR-Chirp3-HD-Charon`). */
  readonly voice: string;
  /** 목소리 종류의 이름. */
  readonly label: string;
  readonly freeChars: number;
  readonly limitChars: number;
  readonly defaultLimitChars: number;
  /** 이번 달에 쓴 글자 수. */
  readonly usedChars: number;
  /** 사용량이 초기화되는 시각. */
  readonly resetsAt: number;
}

/** 바꿀 칸만. */
export interface TtsUsagePatch {
  /** 지금 목소리 종류의 월 한도. null 이면 기본값. */
  readonly limit?: number | null;
  /** Google 결제 보고서에 나온 이번 달 글자 수. */
  readonly reported?: number;
}
