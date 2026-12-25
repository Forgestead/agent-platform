import { log } from '@forgestead/agent-core/log.ts';

import type { ActionResult } from '../api/common.ts';
import type { GitHubConnectionCheck, GitHubConnectionView } from '../api/settings.ts';
import type { GitHubConfig } from '../config/github.ts';
import type { GitHubSwitch } from '../config/github-connection.ts';
import type { GitHubClient } from './github-client.ts';
import { GitHubError } from './github-shared.ts';

/** GitHub 토큰의 글자(fine-grained `github_pat_…`, classic `ghp_…`, 옛 40자). 길이는 넉넉히 받는다. */
const TOKEN_SHAPE = /^[A-Za-z0-9_]{20,255}$/;

export interface GitHubConnectionDeps {
  readonly values: GitHubSwitch;
  /** 저장하기 전의 토큰으로 물어볼 클라이언트를 만든다. */
  readonly client: (config: GitHubConfig) => Pick<GitHubClient, 'me'>;
  /** 지금 도는 이슈 세션이나 질의가 있는가. 있으면 끄지 않는다. */
  readonly working: () => boolean;
  /** 켜진 뒤: 멈춰 있던 세션 정리와 주기 작업 시작. */
  readonly start: () => Promise<void>;
  /** 꺼진 뒤: 주기 작업 중지. */
  readonly stop: () => void;
  /** 토큰이나 스위치가 바뀌었다(기억해 둔 점검 결과와 저장소 목록을 버린다). */
  readonly changed: () => void;
}

const FIXED_TOKEN = 'GITHUB_TOKEN 환경 변수로 지정된 토큰은 화면에서 바꿀 수 없습니다.';
const FIXED_ENABLED = 'ISSUE_ENABLED 환경 변수로 지정된 값은 화면에서 바꿀 수 없습니다.';
const WORKING = '작업 중인 이슈나 리서치가 있습니다. 완료된 뒤 다시 시도하세요.';
const NOT_SAVED = '설정 파일(.env)에 저장하지 못했습니다. 파일 권한을 확인하세요.';

/** 설정 화면의 GitHub 연결: 토큰 확인과 저장, 이슈 에이전트 켜고 끄기. 재시작하지 않는다. 토큰 값은 돌려주지 않는다. */
export class GitHubConnection {
  readonly #d: GitHubConnectionDeps;
  /** 저장과 켜고 끄기를 차례로(확인을 기다리는 동안 다른 저장이 끼어들지 않게). */
  #tail: Promise<unknown> = Promise.resolve();

  constructor(deps: GitHubConnectionDeps) {
    this.#d = deps;
  }

  view(): GitHubConnectionView {
    const { values } = this.#d;
    return {
      connected: values.github.token !== null,
      enabled: values.issue.enabled,
      tokenFixed: values.fixed.token,
      enabledFixed: values.fixed.enabled,
    };
  }

  /** 저장된 토큰의 계정과 만료일. */
  async check(): Promise<GitHubConnectionCheck> {
    return this.#d.values.github.token === null
      ? { ok: false, result: 'GitHub 토큰이 없습니다.', login: null, expiresAt: null }
      : this.#ask(this.#d.values.github);
  }

  /** 토큰을 GitHub 에서 확인한 뒤 저장한다. 처음 연결이면 이슈 에이전트도 켠다. */
  connect(raw: string): Promise<ActionResult> {
    return this.#serial(async () => {
      const { values } = this.#d;
      if (values.fixed.token) {
        return { ok: false, result: FIXED_TOKEN };
      }
      const token = raw.trim();
      if (!TOKEN_SHAPE.test(token)) {
        return { ok: false, result: '토큰 형식이 올바르지 않습니다. GitHub에서 발급한 값 전체를 붙여 넣으세요.' };
      }
      const asked = await this.#ask({ ...values.github, token });
      if (!asked.ok) {
        return { ok: false, result: asked.result };
      }
      const first = values.github.token === null;
      if (!this.#save(() => values.setToken(token))) {
        return { ok: false, result: NOT_SAVED };
      }
      this.#d.changed();
      if (!first || values.issue.enabled) {
        return { ok: true, result: `${asked.result} 바로 적용됩니다.` };
      }
      const on = await this.#enable(true);
      return on.ok
        ? { ok: true, result: `${asked.result} ${on.result}` }
        : { ok: true, result: `${asked.result} 이슈 에이전트는 비활성 상태입니다. ${on.result}` };
    });
  }

  /** 토큰을 지우고 이슈 에이전트를 끈다. */
  disconnect(): Promise<ActionResult> {
    return this.#serial(async () => {
      const { values } = this.#d;
      if (values.fixed.token) {
        return { ok: false, result: FIXED_TOKEN };
      }
      if (values.issue.enabled) {
        const off = await this.#enable(false);
        if (!off.ok) {
          return off;
        }
      }
      if (!this.#save(() => values.setToken(null))) {
        return { ok: false, result: NOT_SAVED };
      }
      this.#d.changed();
      return { ok: true, result: '토큰을 삭제하고 연결을 해제했습니다. GitHub에서도 토큰을 폐기하세요.' };
    });
  }

  setEnabled(on: boolean): Promise<ActionResult> {
    return this.#serial(() => this.#enable(on));
  }

  async #enable(on: boolean): Promise<ActionResult> {
    const { values } = this.#d;
    const done = on ? '이슈 에이전트를 활성화했습니다.' : '이슈 에이전트를 비활성화했습니다.';
    if (values.issue.enabled === on) {
      return { ok: true, result: done };
    }
    if (values.fixed.enabled) {
      return { ok: false, result: FIXED_ENABLED };
    }
    if (on && values.github.token === null) {
      return { ok: false, result: 'GitHub 토큰을 먼저 연결하세요.' };
    }
    if (!on && this.#d.working()) {
      return { ok: false, result: WORKING };
    }
    if (!this.#save(() => values.setEnabled(on))) {
      return { ok: false, result: NOT_SAVED };
    }
    if (on) {
      await this.#d.start();
    } else {
      this.#d.stop();
    }
    this.#d.changed();
    return { ok: true, result: done };
  }

  async #ask(config: GitHubConfig): Promise<GitHubConnectionCheck> {
    try {
      const me = await this.#d.client(config).me();
      return { ok: true, result: `GitHub 계정 ${me.login}에 연결했습니다.`, login: me.login, expiresAt: me.expiresAt };
    } catch (e) {
      const kind = e instanceof GitHubError ? e.kind : 'OTHER';
      const result =
        kind === 'UNAUTHORIZED'
          ? '토큰이 유효하지 않거나 만료되었습니다. GitHub에서 다시 발급하세요.'
          : kind === 'RATE_LIMITED'
            ? 'GitHub 요청 한도에 도달했습니다. 잠시 뒤 다시 시도하세요.'
            : 'GitHub에 연결할 수 없습니다. 네트워크를 확인한 뒤 다시 시도하세요.';
      return { ok: false, result, login: null, expiresAt: null };
    }
  }

  #save(write: () => void): boolean {
    try {
      write();
      return true;
    } catch (e) {
      log.warn(`설정 파일 저장 실패: ${(e as NodeJS.ErrnoException).code ?? (e as Error).name}`);
      return false;
    }
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#tail.then(work, work);
    this.#tail = next.catch(() => undefined);
    return next;
  }
}
