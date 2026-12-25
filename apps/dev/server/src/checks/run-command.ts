import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { blockCredentials, emptyGhConfigDir } from '@forgestead/agent-core/platform/credential-block.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';

/** 검사 명령 하나를 자격 차단 환경에서 돌린다. 이슈 검증과 작업 공간의 검사가 함께 쓴다. */

/** 상한이 0 이하로 설정됐을 때 쓰는 값. */
const DEFAULT_TIMEOUT_MS = 600_000;

/** `setTimeout` 이 받는 가장 큰 지연. 넘으면 바로 울린다. */
const MAX_TIMER_MS = 2_147_483_647;

/** 결과 글에 남기는 마지막 줄 수. */
const TAIL_LINES = 60;

/** 모아 두는 출력의 상한(글자). 넘으면 앞을 버린다 — 실패 요약은 끝에 나온다. */
const OUTPUT_MAX = 4_000_000;

/** 도는 동안 중단 요청을 확인하는 주기. */
export const ABORT_POLL_MS = 250;

/** 명령이 끝난 뒤 남은 출력을 기다리는 상한(명령이 띄워 둔 프로세스가 출력 통로를 잡고 있으면 끝이 오지 않는다). */
const DRAIN_MS = 5_000;

/** 죽인 명령이 실제로 끝나기를 기다리는 상한. */
const KILL_WAIT_MS = 5_000;

export interface CommandOptions {
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly aborted: () => boolean;
  /** 자격 차단 환경 위에 얹는 값. */
  readonly env?: Readonly<Record<string, string>>;
  readonly now?: () => number;
  readonly abortPollMs?: number;
}

/** `unavailable` = 명령을 띄우지 못했다(`output` 은 그 이유). */
export interface CommandOutcome {
  readonly end: 'exit' | 'timeout' | 'abort' | 'unavailable';
  readonly code: number | null;
  /** 표준 출력과 표준 오류를 받은 순서대로 모은 글. */
  readonly output: string;
  readonly elapsedMs: number;
}

/** 상한을 넘기거나 도는 동안 중단이 요청되면 명령과 그 자손(gradle·node)을 함께 죽인다. */
export async function runCheckCommand(cmd: readonly string[], o: CommandOptions): Promise<CommandOutcome> {
  const now = o.now ?? Date.now;
  const t0 = now();
  const done = (end: CommandOutcome['end'], code: number | null, output: string): CommandOutcome => ({
    end,
    code,
    output,
    elapsedMs: now() - t0,
  });

  // 세션이 고친 빌드 스크립트를 봇이 돌린다 — 이슈 세션과 같은 자격 차단(사용자의 git·gh 인증을 실수로 쓰지 않게)
  const env = { ...blockCredentials(cleanEnv(), emptyGhConfigDir()), ...o.env };
  // 데몬 금지(남은 데몬이 작업 폴더의 파일을 잡는다). Windows 는 환경변수 이름의 대소문자를 가리지 않는다
  const gradleOpts = (isWindows() ? Object.keys(env).find((k) => k.toUpperCase() === 'GRADLE_OPTS') : undefined) ?? 'GRADLE_OPTS';
  env[gradleOpts] = `${env[gradleOpts] ?? ''} -Dorg.gradle.daemon=false`.trim();

  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'pipe'>>;
  try {
    child = Bun.spawn([...cmd], { cwd: o.cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  } catch (e) {
    return done('unavailable', null, (e as Error).message);
  }
  const output = collect([child.stdout, child.stderr]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  try {
    const stopped = new Promise<'timeout' | 'abort'>((stop) => {
      timer = setTimeout(() => stop('timeout'), Math.min(o.timeoutMs > 0 ? o.timeoutMs : DEFAULT_TIMEOUT_MS, MAX_TIMER_MS));
      poll = setInterval(() => {
        if (o.aborted()) {
          stop('abort');
        }
      }, o.abortPollMs ?? ABORT_POLL_MS);
    });
    const end = await Promise.race([child.exited, stopped]);
    if (typeof end !== 'number') {
      await killTree(child.pid);
      await within(child.exited, KILL_WAIT_MS);
      return done(end, null, output.text());
    }
    await within(output.finished, DRAIN_MS);
    return done('exit', end, output.text());
  } finally {
    clearTimeout(timer);
    clearInterval(poll);
    output.cancel();
  }
}

/** 화면과 프롬프트에 싣는 글(마지막 줄들만). */
export function outcomeText(r: CommandOutcome, timeoutMs: number): string {
  switch (r.end) {
    case 'unavailable':
      return `실행 불가(${r.output}) — 건너뜀`;
    case 'timeout':
      return `타임아웃(${Math.trunc(timeoutMs / 1000)}s)`;
    case 'abort':
      return '인터럽트';
    case 'exit': {
      const o = tail(r.output, TAIL_LINES);
      return o.trim() === '' ? `(출력 없음, exit ${r.code})` : o;
    }
  }
}

/** 여러 출력 통로를 받은 순서대로 한 글로 모은다(통로마다 따로 풀어 글자가 조각 경계에서 깨지지 않게). */
function collect(streams: readonly ReadableStream<Uint8Array>[]): { text: () => string; finished: Promise<void>; cancel: () => void } {
  let text = '';
  const add = (part: string): void => {
    text += part;
    if (text.length > OUTPUT_MAX * 1.5) {
      text = text.slice(-OUTPUT_MAX);
    }
  };
  const readers = streams.map((s) => s.getReader());
  const finished = Promise.all(
    readers.map(async (reader) => {
      const decoder = new TextDecoder('utf-8');
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          add(decoder.decode(value, { stream: true }));
        }
        add(decoder.decode());
      } catch {
        // 읽기 실패 — 받은 데까지만 쓴다
      }
    }),
  ).then(() => undefined);
  return {
    text: () => text,
    finished,
    cancel: () => {
      for (const reader of readers) {
        void reader.cancel().catch(() => undefined);
      }
    },
  };
}

/** `promise` 를 기다리되 `ms` 를 넘기지 않는다. */
async function within(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<void>((wake) => {
        timer = setTimeout(wake, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** 마지막 `count` 줄. */
export function tail(s: string, count: number): string {
  const all = s.trim().split(/\r\n|\r|\n/);
  const from = Math.max(0, all.length - count);
  return (from > 0 ? `… (${from}줄 생략)\n` : '') + all.slice(from).join('\n');
}
