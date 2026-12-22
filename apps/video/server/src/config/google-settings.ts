import { eq, inArray } from 'drizzle-orm';

import type { GoogleSettingsPatch, GoogleSettingsView } from '../api/lecture.ts';
import type { VideoDatabase } from '../db/open.ts';
import { setting } from '../db/schema.ts';
import type { AppConfig, TtsConfig, YouTubeConfig } from './config.ts';

/** 화면에서 넣은 Google 값의 설정 열쇠(`setting` 표). */
export const GOOGLE_SETTING_KEYS = {
  ttsKey: 'google.ttsKey',
  clientId: 'google.clientId',
  clientSecret: 'google.clientSecret',
} as const;

type Field = keyof typeof GOOGLE_SETTING_KEYS;

export interface GoogleSettingsDeps {
  readonly db: VideoDatabase['db'];
  readonly config: AppConfig;
  /** OAuth 클라이언트가 바뀌었다(옛 클라이언트로 받은 유튜브 연결을 지운다). */
  readonly onClientChanged?: () => void;
}

/**
 * 목소리 키와 유튜브 OAuth 클라이언트. 화면에서 넣은 값(DB `setting`)이 먼저고, 없으면 `.env` 값이다.
 * 비밀(목소리 키, 보안 비밀)은 응답에 다시 싣지 않고 「있음」과 출처만 알린다. 클라이언트 ID 는 비밀이 아니라 보인다.
 * DB 값은 프로세스 환경에 넣지 않으므로 Claude 와 자식 프로세스에 가지 않는다.
 */
export class GoogleSettings {
  constructor(private readonly deps: GoogleSettingsDeps) {}

  tts(): TtsConfig {
    return { ...this.deps.config.tts, googleKey: this.read('ttsKey') ?? this.deps.config.tts.googleKey };
  }

  youtube(): YouTubeConfig | null {
    const env = this.deps.config.youtube;
    const clientId = this.read('clientId') ?? env?.clientId ?? null;
    const clientSecret = this.read('clientSecret') ?? env?.clientSecret ?? null;
    return clientId === null || clientSecret === null ? null : { clientId, clientSecret };
  }

  view(): GoogleSettingsView {
    const env = this.deps.config;
    const source = (field: Field, fromEnv: string | null | undefined) =>
      this.read(field) !== null ? 'screen' : fromEnv != null ? 'env' : null;
    return {
      ttsKey: source('ttsKey', env.tts.googleKey),
      clientId: this.read('clientId') ?? env.youtube?.clientId ?? null,
      clientIdSource: source('clientId', env.youtube?.clientId),
      clientSecret: source('clientSecret', env.youtube?.clientSecret),
    };
  }

  /** 준 칸만 바꾼다. 빈 글이나 null 은 화면 값을 지운다(`.env` 값이 있으면 그것으로 돌아간다). */
  update(patch: GoogleSettingsPatch): GoogleSettingsView {
    const before = this.youtube();
    for (const field of Object.keys(GOOGLE_SETTING_KEYS) as Field[]) {
      const value = patch[field];
      if (value === undefined) {
        continue;
      }
      const key = GOOGLE_SETTING_KEYS[field];
      const clean = value?.trim() ?? '';
      if (clean === '') {
        this.deps.db.delete(setting).where(eq(setting.key, key)).run();
      } else {
        this.deps.db
          .insert(setting)
          .values({ key, value: clean })
          .onConflictDoUpdate({ target: setting.key, set: { value: clean } })
          .run();
      }
    }
    const after = this.youtube();
    if (before?.clientId !== after?.clientId || before?.clientSecret !== after?.clientSecret) {
      this.deps.onClientChanged?.();
    }
    return this.view();
  }

  /** 화면 값을 모두 지운다(시험 정리용). */
  clear(): void {
    this.deps.db
      .delete(setting)
      .where(inArray(setting.key, Object.values(GOOGLE_SETTING_KEYS)))
      .run();
  }

  private read(field: Field): string | null {
    return this.deps.db.select().from(setting).where(eq(setting.key, GOOGLE_SETTING_KEYS[field])).get()?.value ?? null;
  }
}
