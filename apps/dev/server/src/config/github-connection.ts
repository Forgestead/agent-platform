import { join } from 'node:path';

import { type EnvMap, isBlank } from '@forgestead/agent-core/config/env.ts';
import { writeEnvValues } from '@forgestead/agent-core/config/env-write.ts';

import { ENV_FILE } from '../boot/env-template.ts';
import type { AppConfig } from './config.ts';
import type { GitHubConfig } from './github.ts';
import type { IssueConfig } from './issue.ts';

const TOKEN_KEY = 'GITHUB_TOKEN';
const ENABLED_KEY = 'ISSUE_ENABLED';

/**
 * 재시작 없이 바뀌는 GitHub 토큰과 이슈 에이전트 스위치.
 * `github` 와 `issue` 는 읽을 때마다 지금 값을 준다. 쓰는 쪽은 값을 따로 베껴 두지 말고 이 객체에서 읽는다.
 *
 * 값은 `.env` 에 둔다. DB 에 두면 세션의 읽기 금지(`.env`)가 덮지 않는 자리에 토큰이 하나 더 생긴다.
 * OS 환경변수가 `.env` 보다 먼저이므로, 환경변수로 준 값은 화면에서 바꾸지 못한다(`fixed`).
 */
export class GitHubSwitch {
  readonly github: GitHubConfig;
  readonly issue: IssueConfig;
  readonly fixed: { readonly token: boolean; readonly enabled: boolean };
  readonly #file: string;
  #token: string | null;
  #enabled: boolean;

  constructor(config: Pick<AppConfig, 'home' | 'github' | 'issue'>, osEnv: EnvMap = process.env) {
    this.#file = join(config.home, ENV_FILE);
    this.#token = config.github.token;
    this.#enabled = config.issue.enabled;
    this.fixed = { token: !isBlank(osEnv[TOKEN_KEY]), enabled: !isBlank(osEnv[ENABLED_KEY]) };
    const token = () => this.#token;
    const enabled = () => this.#enabled;
    this.github = {
      ...config.github,
      get token() {
        return token();
      },
    };
    this.issue = {
      ...config.issue,
      get enabled() {
        return enabled();
      },
    };
  }

  /** 토큰을 저장하고 바로 쓴다. null 이면 지운다. 파일에 쓰지 못하면 던지고 값은 그대로다. */
  setToken(token: string | null): void {
    writeEnvValues(this.#file, { [TOKEN_KEY]: token ?? '' });
    this.#token = token;
  }

  setEnabled(on: boolean): void {
    writeEnvValues(this.#file, { [ENABLED_KEY]: String(on) });
    this.#enabled = on;
  }
}
