import { homedir } from 'node:os';

import { locateClaude } from '@forgestead/agent-core/claude/locator.ts';
import { parseVersion, probeVersion } from '@forgestead/agent-core/claude/probe.ts';
import { capture } from '@forgestead/agent-core/platform/capture.ts';

import type { ClaudeState, ClaudeView } from './api/claude.ts';

/** 화면을 여닫을 때마다 새로 띄우지 않는다. 「다시 확인」은 바로 본다 */
const FRESH_MS = 5 * 60_000;
const AUTH_TIMEOUT_MS = 15_000;

export interface ClaudeDeps {
  /** 실행 파일 자리. 없으면 null. 부를 때마다 다시 찾는다(틀을 켠 채 설치할 수 있다) */
  readonly locate: () => string | null;
  readonly version: (executable: string) => Promise<string | null>;
  /** `claude auth status` 가 낸 글. 답하지 않으면 null */
  readonly auth: (executable: string) => Promise<string | null>;
  readonly now: () => number;
}

/** 이 PC 의 Claude Code 를 찾는다. `configured` 는 플랫폼과 같은 설정(`CLAUDE_EXE_COMMAND`)이다. */
export function claudeDeps(configured: string | undefined): ClaudeDeps {
  return {
    locate: () => configured ?? locateClaude(process.platform, homedir(), process.env.PATH ?? process.env.Path, process.env.APPDATA),
    version: async (executable) => {
      const r = await probeVersion(executable);
      return r.ok ? parseVersion(r.message) : null;
    },
    auth: async (executable) => {
      const r = await capture([executable, 'auth', 'status', '--json'], AUTH_TIMEOUT_MS);
      return r.kind === 'done' ? r.out : null;
    },
    now: Date.now,
  };
}

/** Claude Code 가 설치되어 있고 로그인했는지. 자격 증명은 읽지 않고 Claude Code 에게 묻는다. */
export class Claude {
  readonly #deps: ClaudeDeps;
  #last: ClaudeView | null = null;
  #reading: Promise<ClaudeView> | null = null;

  constructor(deps: ClaudeDeps) {
    this.#deps = deps;
  }

  async view(): Promise<ClaudeView> {
    const last = this.#last;
    return last !== null && this.#deps.now() - last.checkedAt < FRESH_MS ? last : this.check();
  }

  /** 지금 다시 확인한다. 확인하는 중이면 그것을 함께 기다린다. */
  check(): Promise<ClaudeView> {
    this.#reading ??= this.#read().finally(() => {
      this.#reading = null;
    });
    return this.#reading;
  }

  async #read(): Promise<ClaudeView> {
    const { locate, version, auth, now } = this.#deps;
    const path = locate();
    const v = path === null ? null : await version(path);
    const view: ClaudeView =
      path === null || v === null
        ? { state: 'missing', version: null, path, account: null, checkedAt: now() }
        : { ...parseAuth(await auth(path)), version: v, path, checkedAt: now() };
    this.#last = view;
    return view;
  }
}

/** `claude auth status --json` 의 답에서 쓰는 칸만. 이메일과 조직은 버린다. */
export function parseAuth(out: string | null): { readonly state: ClaudeState; readonly account: string | null } {
  const raw = fieldsOf(out);
  if (typeof raw?.loggedIn !== 'boolean') {
    return { state: 'unknown', account: null };
  }
  if (!raw.loggedIn) {
    return { state: 'signed-out', account: null };
  }
  const plan = raw.subscriptionType;
  const account =
    typeof plan === 'string' && /^[a-z]+$/i.test(plan)
      ? `Claude ${plan[0]!.toUpperCase()}${plan.slice(1)}`
      : typeof raw.authMethod === 'string' && /api.?key/i.test(raw.authMethod)
        ? 'API key'
        : null;
  return { state: 'connected', account };
}

function fieldsOf(out: string | null): { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: unknown } | null {
  try {
    return JSON.parse(out ?? '') as ReturnType<typeof fieldsOf>;
  } catch {
    return null;
  }
}
