import { randomUUID, type UUID } from 'node:crypto';

import type { StreamMessage } from '@forgestead/agent-core/claude/stream.ts';

/**
 * 도는 실행에 사용자의 말을 넣는다(이슈 작업 중 대화, 3.10.0). core 실행기는 프롬프트를 글 하나로만 넘기므로, SDK `query` 를 감싸
 * 첫 프롬프트와 나중에 온 말을 한 입력 스트림으로 준다.
 *
 * Claude Code 2.1.353 · SDK 0.3.336 실측:
 * - 도구를 쓰는 중에 넣은 말은 그 도구가 끝난 자리에서 읽힌다. 답한 뒤 하던 일을 마저 하고, result 는 하나다(그 글에 중간 답은 없다).
 * - 글을 쓰는 중이거나 끝난 직후에 넣은 말은 새 차례로 이어지고 result 가 하나 더 온다. `usage`·`num_turns` 는 차례마다의 값이고
 *   `total_cost_usd`·`modelUsage` 는 누적이다.
 * - 읽힌 때는 그 말의 uuid 로 `command_lifecycle` 의 `started` 가 온다.
 *
 * core 는 첫 result 를 받으면 끝난 실행으로 보고 잠시 뒤 프로세스를 정리한다. 그래서 아직 읽히지 않은 말이 있으면 result 를 붙들고
 * 있다가, 마지막 것과 합쳐 하나만 넘긴다.
 */

/** SDK 의 사용자 메시지 가운데 쓰는 부분. */
interface UserMessage {
  readonly type: 'user';
  readonly message: { readonly role: 'user'; readonly content: string };
  readonly parent_tool_use_id: null;
  readonly uuid?: UUID;
  readonly priority?: 'next';
  readonly client_composed?: true;
}

/** 실행에 넣을 말 하나. `id` 는 부르는 쪽의 번호로, 읽혔을 때 그대로 돌려준다. */
export interface LiveMessage {
  readonly id: number;
  readonly text: string;
}

export class LiveInput {
  readonly #onTold: (id: number, read: boolean) => void;
  readonly #outbox: UserMessage[] = [];
  /** 넣었지만 아직 읽히지 않은 말(uuid → 번호). */
  readonly #unread = new Map<string, number>();
  /** 지금 차례에서 읽힌 말. */
  readonly #readThisTurn: number[] = [];
  #wake: (() => void) | null = null;
  #closed = false;

  /** `onTold(id, true)`: 읽혔다. `onTold(id, false)`: 읽은 차례가 오류로 끝나 다시 전해야 한다. */
  constructor(onTold: (id: number, read: boolean) => void) {
    this.#onTold = onTold;
  }

  /** 말을 넣는다. 실행이 이미 끝나 가면(입력을 닫았으면) false. */
  tell(message: LiveMessage): boolean {
    if (this.#closed) {
      return false;
    }
    const uuid = randomUUID();
    this.#unread.set(uuid, message.id);
    // `client_composed`: 글 그대로 전한다 — `@경로` 를 파일로 펼치거나 `/명령` 으로 읽지 않는다
    this.#push({ ...userMessage(message.text), uuid, priority: 'next', client_composed: true });
    return true;
  }

  close(): void {
    this.#closed = true;
    this.#wake?.();
  }

  /** SDK `query` 를 이 입력으로 감싼다. `killed` 면 붙들지 않고 바로 끝낸다. */
  wrap<O extends { extraArgs?: Record<string, string | null> }, H extends AsyncIterable<unknown>>(
    query: (params: { prompt: AsyncIterable<UserMessage>; options: O }) => H,
    killed: () => boolean,
  ): (params: { prompt: string; options: O }) => H {
    return ({ prompt, options }) => {
      this.#push(userMessage(prompt));
      const handle = query({
        prompt: this.#input(),
        options: { ...options, extraArgs: { ...options.extraArgs, 'replay-user-messages': null } },
      });
      const merged = this.#merge(handle, killed);
      // 중단(`interrupt`)은 원래 손잡이의 것을 쓴다
      return new Proxy(handle, {
        get: (target, key) => {
          if (key === Symbol.asyncIterator) {
            return () => merged;
          }
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
  }

  #push(message: UserMessage): void {
    this.#outbox.push(message);
    this.#wake?.();
  }

  async *#input(): AsyncGenerator<UserMessage> {
    for (;;) {
      for (let next = this.#outbox.shift(); next !== undefined; next = this.#outbox.shift()) {
        yield next;
      }
      if (this.#closed) {
        return;
      }
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
      this.#wake = null;
    }
  }

  async *#merge(messages: AsyncIterable<unknown>, killed: () => boolean): AsyncGenerator<unknown> {
    const held: StreamMessage[] = [];
    let released = false;
    try {
      for await (const raw of messages) {
        const message = raw as StreamMessage;
        this.#noteRead(message);
        if (message.type !== 'result' || released) {
          yield message;
          continue;
        }
        if (held.length > 0 && !isGood(message)) {
          this.#readThisTurn.forEach((id) => this.#onTold(id, false)); // 앞 차례의 결과를 쓴다 — 이 차례가 읽은 말은 반영되지 않았다
        }
        this.#readThisTurn.length = 0;
        held.push(message);
        if (this.#unread.size === 0 || !isGood(message) || killed()) {
          this.close();
          released = true;
          yield mergeResults(held);
          if (this.#unread.size > 0) {
            // 넣어 둔 말은 Claude Code 의 줄에 남아 새 차례를 시작할 수 있다. 여기서 끝내야 core 가 프로세스를 정리한다 —
            // 읽히지 않은 말은 부르는 쪽이 다음 실행에 싣는다
            return;
          }
        }
      }
    } catch (e) {
      if (!released && held.length > 0) {
        released = true;
        yield mergeResults(held);
      }
      throw e;
    } finally {
      this.close();
    }
    if (!released && held.length > 0) {
      yield mergeResults(held);
    }
  }

  #noteRead(message: StreamMessage): void {
    const started = message.type === 'command_lifecycle' && message.state === 'started';
    const uuid = started ? message.command_uuid : message.type === 'user' && message.isReplay === true ? message.uuid : null;
    if (typeof uuid !== 'string') {
      return;
    }
    const id = this.#unread.get(uuid);
    if (id !== undefined) {
      this.#unread.delete(uuid);
      this.#readThisTurn.push(id);
      this.#onTold(id, true);
    }
  }
}

function userMessage(text: string): UserMessage {
  return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
}

const isGood = (r: StreamMessage): boolean => r.is_error !== true && (r.subtype ?? 'success') === 'success';

const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'] as const;

/**
 * 차례마다의 result 를 하나로 합친다. 토큰과 턴 수는 더하고(차례마다의 값이다), 비용과 `modelUsage` 는 마지막 것을 쓴다(누적이다).
 * 뒤 차례가 오류로 끝나도 앞 차례의 결과가 온전하면 그것을 쓴다.
 */
export function mergeResults(results: readonly StreamMessage[]): StreamMessage {
  const last = results[results.length - 1]!;
  if (results.length === 1) {
    return last;
  }
  const good = results.filter(isGood);
  const sum = (pick: (r: StreamMessage) => unknown): number =>
    results.reduce((total, r) => {
      const n = pick(r);
      return total + (typeof n === 'number' && Number.isFinite(n) ? n : 0);
    }, 0);
  const usageOf = (r: StreamMessage): Record<string, unknown> => (r.usage ?? {}) as Record<string, unknown>;
  return {
    ...(good.at(-1) ?? last),
    result: reportOf(good.map((r) => (typeof r.result === 'string' ? r.result : ''))) ?? last.result,
    num_turns: sum((r) => r.num_turns),
    usage: { ...usageOf(last), ...Object.fromEntries(USAGE_KEYS.map((key) => [key, sum((r) => usageOf(r)[key])])) },
    total_cost_usd: last.total_cost_usd,
    modelUsage: last.modelUsage,
  };
}

/**
 * 여러 차례의 글 가운데 보고로 쓸 것. 첫 보고(「## 답변」 말고 다른 절이 있는 글)를 고르고, 뒤의 글은 그 절을 절반 넘게 다시 적었을 때만
 * 고쳐 쓴 보고로 본다 — 절을 몇 개 붙인 답변이 설계나 변경 요약을 밀어내지 않게. 보고가 없으면 첫 글.
 */
export function reportOf(texts: readonly string[]): string | undefined {
  const first = texts.findIndex((t) => headings(t).length > 0);
  if (first < 0) {
    return texts.find((t) => t.trim() !== '');
  }
  const wanted = headings(texts[first]!);
  return texts.findLast((t, i) => i >= first && wanted.filter((h) => headings(t).includes(h)).length * 2 > wanted.length);
}

function headings(text: string): string[] {
  return [...text.matchAll(/^## (.+?)\s*$/gm)].map((m) => m[1]!).filter((h) => h !== '답변');
}
