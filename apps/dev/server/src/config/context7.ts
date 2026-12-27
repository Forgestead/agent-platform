import { join } from 'node:path';

import { type EnvMap, isBlank } from '@forgestead/agent-core/config/env.ts';
import { writeEnvValues } from '@forgestead/agent-core/config/env-write.ts';

import { ENV_FILE } from '../boot/env-template.ts';
import { parseBool } from './issue.ts';

export const CONTEXT7_KEY = 'CONTEXT7_API_KEY';
const ENABLED_KEY = 'CONTEXT7_ENABLED';

/** 기본 제공 MCP 서버 Context7(라이브러리 공식 문서). 검색어가 외부 서비스로 나가므로 기본은 꺼짐이다. */
export interface Context7Config {
  readonly enabled: boolean;
  /** 없어도 쓸 수 있다. */
  readonly key: string | null;
}

export function context7Config(get: (key: string) => string | undefined): Context7Config {
  const key = get(CONTEXT7_KEY);
  return {
    enabled: parseBool(ENABLED_KEY, get(ENABLED_KEY), false),
    key: isBlank(key) ? null : key.trim(),
  };
}

/** 재시작 없이 바뀌는 Context7 스위치와 키. 값은 GitHub 토큰처럼 `.env` 에 두고, OS 환경변수로 준 값은 화면에서 바꾸지 못한다. */
export class Context7Switch implements Context7Config {
  readonly fixed: { readonly key: boolean; readonly enabled: boolean };
  readonly #file: string;
  #enabled: boolean;
  #key: string | null;

  constructor(home: string, initial: Context7Config, osEnv: EnvMap = process.env) {
    this.#file = join(home, ENV_FILE);
    this.#enabled = initial.enabled;
    this.#key = initial.key;
    this.fixed = { key: !isBlank(osEnv[CONTEXT7_KEY]), enabled: !isBlank(osEnv[ENABLED_KEY]) };
  }

  get enabled(): boolean {
    return this.#enabled;
  }

  get key(): string | null {
    return this.#key;
  }

  /** 파일에 쓰지 못하면 던지고 값은 그대로다. */
  setEnabled(on: boolean): void {
    writeEnvValues(this.#file, { [ENABLED_KEY]: String(on) });
    this.#enabled = on;
  }

  setKey(key: string | null): void {
    writeEnvValues(this.#file, { [CONTEXT7_KEY]: key ?? '' });
    this.#key = key;
  }
}
