/**
 * 프로젝트에서 고르는 AI 목소리(Google Chirp 3 HD 한국어). 화면도 읽으므로 아무것도 가져오지 않는다.
 * 모두 같은 무료 한도(`TTS_TIERS['chirp3-hd']`)를 쓴다.
 */
export interface VoiceInfo {
  /** Google 의 목소리 이름. */
  readonly name: string;
  readonly label: string;
  readonly gender: '남성' | '여성';
}

export const VOICES: readonly VoiceInfo[] = [
  { name: 'ko-KR-Chirp3-HD-Fenrir', label: '힘 있게', gender: '남성' },
  { name: 'ko-KR-Chirp3-HD-Puck', label: '경쾌하게', gender: '남성' },
  { name: 'ko-KR-Chirp3-HD-Charon', label: '차분하게', gender: '남성' },
  { name: 'ko-KR-Chirp3-HD-Zephyr', label: '밝게', gender: '여성' },
  { name: 'ko-KR-Chirp3-HD-Kore', label: '또렷하게', gender: '여성' },
];

/** 새 프로젝트 창이 처음에 골라 두는 목소리. */
export const NEW_PROJECT_VOICE = 'ko-KR-Chirp3-HD-Fenrir';

export function voiceInfo(name: string): VoiceInfo | null {
  return VOICES.find((v) => v.name === name) ?? null;
}

/** 샘플로 읽는 글. 묻는 말과 놀라는 말이 있어 목소리의 느낌이 드러난다. */
export const VOICE_SAMPLE_TEXT = '지금, 컴퓨터 전원을 끄면 어떻게 될까요? 램에 있던 건, 전부 날아갑니다!';

export interface VoicesView {
  /** 목소리 키가 있어 샘플을 들을 수 있다. */
  readonly ready: boolean;
  /** 프로젝트에서 고르지 않았을 때 쓰는 목소리. */
  readonly fallback: string;
}
