import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { VOICE_SAMPLE_TEXT } from '../api/voices.ts';
import type { SpeechEngine } from './speech.ts';
import { encodeWav } from './wav.ts';

/**
 * 목소리 샘플. 한 번 만든 것은 홈의 `.cache/voice-samples/` 에 두고 다시 쓴다 —
 * 들을 때마다 무료 한도를 쓰지 않는다. 목소리나 속도가 다르면 따로 만든다.
 */
export class VoiceSamples {
  private readonly dir: string;
  /** 만드는 중인 것. 단추를 거듭 눌러도 한 번만 만든다. */
  private readonly making = new Map<string, Promise<Uint8Array>>();

  constructor(home: string) {
    this.dir = join(home, '.cache', 'voice-samples');
  }

  async get(engine: SpeechEngine): Promise<Uint8Array> {
    const key = createHash('sha256').update(`${engine.voiceKey}\n${VOICE_SAMPLE_TEXT}`).digest('hex').slice(0, 24);
    const file = join(this.dir, `${key}.wav`);
    if (existsSync(file)) {
      return readFileSync(file);
    }
    const current = this.making.get(key);
    if (current !== undefined) {
      return current;
    }
    const made = this.make(engine, file).finally(() => this.making.delete(key));
    this.making.set(key, made);
    return made;
  }

  /** 창을 닫아도 끝까지 만들어 둔다(이미 센 글자를 버리지 않게). */
  private async make(engine: SpeechEngine, file: string): Promise<Uint8Array> {
    const wav = encodeWav(await engine.synthesize(VOICE_SAMPLE_TEXT, AbortSignal.timeout(30_000)));
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(`${file}.tmp`, wav);
    renameSync(`${file}.tmp`, file);
    return wav;
  }
}
