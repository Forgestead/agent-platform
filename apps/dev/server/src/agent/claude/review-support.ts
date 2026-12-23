import { askSilently, type SilentOptions } from '@forgestead/agent-core/claude/silent-session.ts';
import { log } from '@forgestead/agent-core/log.ts';

import type { SdkContext } from './sdk-context.ts';
import { disallowedTools, permissionMode, REVIEW_TOOLS } from './tools.ts';

/** `/code-review` 가 있는지 묻는 상한(실측: 0.4초에 답한다). 넘으면 모르는 것으로 본다. */
const SUPPORT_TIMEOUT_MS = 15_000;

/** Claude Code 의 내장 리뷰 명령. */
export const REVIEW_COMMAND = 'code-review';

/** 이 PC 의 Claude Code 에 `/code-review` 가 있는지 확인하고, 리뷰 세션을 격리한다. */
export class ReviewSupport {
  readonly #c: SdkContext;

  constructor(c: SdkContext) {
    this.#c = c;
  }

  /**
   * `/code-review`(Claude Code 자신의 명령)를 쓸 수 있는가. 토큰을 쓰지 않는다: 아무 입력도 보내지 않는 세션을 띄워 명령 목록만 묻고 끊는다
   * (실측: 0.4초에 답, assistant·result 메시지 없음). **「있다」만 기억한다**: 「없다」를 기억하면 Claude Code 를 올린 뒤에도(스스로도 자주
   * 올라간다) 플랫폼을 다시 띄울 때까지 내장 리뷰어만 돈다 — 없다·모른다(Claude Code 를 못 띄움·상한)는 다음에 다시 묻는다(리뷰·설치 점검이
   * 드물게 부르니 1초 안팎의 비용은 받아들인다). 기억한 「있다」 뒤에 명령이 사라진 경우는 리뷰가 init 을 보고 내장 리뷰어로 대신한다.
   * 같은 때 들어온 물음은 하나로 합친다.
   */
  async reviewSupport(): Promise<boolean | null> {
    if (this.#c.reviewSupported) {
      return true;
    }
    this.#c.supportProbe ??= this.#probeSupport().finally(() => {
      this.#c.supportProbe = null;
    });
    const answer = await this.#c.supportProbe;
    if (answer === true) {
      this.#c.reviewSupported = true;
    }
    return answer;
  }

  async #probeSupport(): Promise<boolean | null> {
    // 리뷰 세션과 같은 옵션·환경으로 묻는다(다른 설정으로 물으면 답이 달라질 수 있다 — 슬래시 명령을 끄면 명령이 없다)
    const options: SilentOptions = {
      ...this.#reviewIsolation(true),
      disallowedTools: disallowedTools('REVIEW', false, false, false, { runDir: this.#c.deps.runDir }),
      allowedTools: [...REVIEW_TOOLS],
      permissionMode: permissionMode(null, 'REVIEW', false),
    };
    try {
      const commands = await askSilently(this.#c.silentDeps(), options, this.#c.deps.supportTimeoutMs ?? SUPPORT_TIMEOUT_MS, (handle) =>
        handle.supportedCommands?.(),
      );
      return commands === null ? null : commands.some((c) => c.name === REVIEW_COMMAND && c.builtin === true);
    } catch (e) {
      log.warn(`claude(agent) /code-review 확인 실패: ${e instanceof Error ? e.name : typeof e}`);
      return null;
    }
  }

  /**
   * PR 리뷰 세션을 사용자·프로젝트 설정에서 떼어 놓는 SDK 옵션(다른 단계와 다른 것만). Claude Code 2.1.337 실측:
   * - `settingSources: []` — 사용자·프로젝트의 settings.json(훅·allow 규칙·플러그인 스킬)과 CLAUDE.md 를 싣지 않는다. `['user']` 만 줘도
   *   사용자 설정의 allow 규칙이 `dontAsk` 에서 통해 허용 목록에 없는 `git add -A` 가 돌았다. `[]` 여도 구독 로그인과 내장 명령은 그대로다.
   * - `autoMemoryEnabled: false` — 자동 메모리(작업트리는 기준 저장소의 메모리 폴더를 함께 쓴다)를 읽지도 쓰지도 않는다.
   * - `/code-review` 를 부르는 차례만 슬래시 명령을 켠다: `--disable-slash-commands` 가 있으면 `Skill` 도구가 없다. `skills` 로 그 스킬 하나만 연다.
   */
  #reviewIsolation(skill: boolean): Partial<SilentOptions> {
    return {
      settingSources: [],
      settings: { autoMemoryEnabled: false },
      ...(skill ? { skills: [REVIEW_COMMAND] } : { extraArgs: { 'disable-slash-commands': null } }),
    };
  }
}
