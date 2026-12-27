import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { Context7View } from '../api/settings.ts';
import { CONTEXT7_KEY, type Context7Switch } from '../config/context7.ts';
import type { Settings } from '../setting/settings.ts';
import type { McpServerConfig } from './mcp-server.ts';

export const CONTEXT7 = 'context7';
export const CONTEXT7_URL = 'https://mcp.context7.com/mcp';
export const CONTEXT7_TOOLS: readonly string[] = ['resolve-library-id', 'query-docs'];
const KEY_USAGE = 'context7_usage';
/** `.env` 한 줄에 적을 수 있는 키의 꼴. */
const API_KEY = /^[A-Za-z0-9_-]{8,200}$/;

export interface Context7Deps {
  readonly values: Context7Switch;
  readonly settings: Pick<Settings, 'get' | 'set'>;
  /** MCP 기능 전체(`MCP_ENABLED`). */
  readonly mcpEnabled: boolean;
  /** 같은 이름으로 직접 등록한 서버가 있는가. */
  readonly registered: () => boolean;
  readonly now?: () => Date;
}

/** 기본 제공 MCP 서버 Context7 의 설정과 이번 달 조회 횟수. */
export class Context7 {
  readonly #d: Context7Deps;

  constructor(deps: Context7Deps) {
    this.#d = deps;
  }

  get enabled(): boolean {
    return this.#d.mcpEnabled && this.#d.values.enabled;
  }

  /** 키 값은 싣지 않는다. */
  view(): Context7View {
    const { values, mcpEnabled, registered } = this.#d;
    return {
      enabled: values.enabled,
      enabledFixed: values.fixed.enabled,
      hasKey: values.key !== null,
      keyFixed: values.fixed.key,
      mcpEnabled,
      registered: registered(),
      calls: this.#calls(),
    };
  }

  setEnabled(on: boolean): void {
    if (this.#d.values.fixed.enabled) {
      throw new InputError('CONTEXT7_ENABLED 환경 변수로 지정된 값은 화면에서 바꿀 수 없습니다.');
    }
    this.#d.values.setEnabled(on);
  }

  /** null 이면 삭제한다. */
  setKey(raw: string | null): void {
    if (this.#d.values.fixed.key) {
      throw new InputError('CONTEXT7_API_KEY 환경 변수로 지정된 키는 화면에서 바꿀 수 없습니다.');
    }
    const key = raw === null ? null : raw.trim();
    if (key !== null && !API_KEY.test(key)) {
      throw new InputError('API 키 형식이 올바르지 않습니다. Context7에서 만든 키를 그대로 붙여 넣어 주세요.');
    }
    this.#d.values.setKey(key);
  }

  /** 세션에 실을 서버. 키는 자리표시자로 넘기고 값은 세션 환경으로만 준다(명령행에 보이지 않게). */
  server(): { readonly config: McpServerConfig; readonly env: Readonly<Record<string, string>> } {
    const { key } = this.#d.values;
    return key === null
      ? { config: { type: 'http', url: CONTEXT7_URL }, env: {} }
      : {
          config: { type: 'http', url: CONTEXT7_URL, headers: { Authorization: `Bearer \${${CONTEXT7_KEY}}` } },
          env: { [CONTEXT7_KEY]: key },
        };
  }

  countCall(): void {
    this.#d.settings.set(KEY_USAGE, JSON.stringify({ month: this.#month(), calls: this.#calls() + 1 }));
  }

  #calls(): number {
    try {
      const v = JSON.parse(this.#d.settings.get(KEY_USAGE) ?? '{}') as { month?: unknown; calls?: unknown };
      return v.month === this.#month() && typeof v.calls === 'number' ? v.calls : 0;
    } catch {
      return 0;
    }
  }

  #month(): string {
    const at = this.#d.now?.() ?? new Date();
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`;
  }
}
