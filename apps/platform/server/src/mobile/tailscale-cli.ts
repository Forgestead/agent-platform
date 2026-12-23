import { existsSync } from 'node:fs';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';

export interface CommandOutput {
  /** 끝나기 전에 돌아왔으면(찾던 글이 나옴, 상한이 지남) null */
  readonly code: number | null;
  /** 표준 출력과 표준 오류를 이은 글. 끝나기 전에 돌아왔으면 그때까지 나온 것 */
  readonly text: string;
  /** 상한이 지나 끊었다 */
  readonly timedOut?: boolean;
}

/** `until` 에 맞는 글이 나오면 명령이 끝나기를 기다리지 않는다 */
export type RunTailscale = (args: readonly string[], until?: RegExp) => Promise<CommandOutput>;

const TIMEOUT_MS = 20_000;

const BINARIES = [
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/opt/homebrew/bin/tailscale',
  '/usr/local/bin/tailscale',
  'C:\\Program Files\\Tailscale\\tailscale.exe',
];

/** 설치된 Tailscale CLI. 없으면 null */
export function findTailscale(): RunTailscale | null {
  const bin = Bun.which('tailscale') ?? BINARIES.find((p) => existsSync(p));
  return bin === undefined ? null : (args, until) => runCommand([bin, ...args], until);
}

/**
 * 명령 하나를 돌린다. 끝나거나, `until` 에 맞는 글이 나오거나, 상한이 지나면 바로 돌아오고 남은 프로세스는 자손까지 끝낸다.
 * macOS 의 `/usr/local/bin/tailscale` 은 진짜 실행 파일을 자식으로 띄우는 스크립트다. 스크립트만 끊고 출력이 닫히기를 기다리면
 * 테일넷의 허용을 기다리는 `serve` 가 파이프를 붙잡고 있어 끝나지 않는다(실측).
 */
export async function runCommand(cmd: readonly string[], until?: RegExp, timeoutMs = TIMEOUT_MS): Promise<CommandOutput> {
  const child = Bun.spawn([...cmd], {
    // macOS 앱의 실행 파일은 이 변수가 있어야 화면 없이 명령으로 돈다
    env: { ...cleanEnv(), TAILSCALE_BE_CLI: '1' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const parts = ['', ''];
  const soFar = (): string => parts.join('\n').trim();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<CommandOutput>((resolve, reject) => {
      const read = async (stream: ReadableStream<Uint8Array>, i: 0 | 1): Promise<void> => {
        const decoder = new TextDecoder();
        for await (const chunk of stream) {
          parts[i] += decoder.decode(chunk, { stream: true });
          if (until?.test(parts[i] ?? '') === true) {
            resolve({ code: null, text: soFar() });
          }
        }
      };
      timer = setTimeout(() => resolve({ code: null, text: soFar(), timedOut: true }), timeoutMs);
      Promise.all([child.exited, read(child.stdout, 0), read(child.stderr, 1)]).then(([code]) => resolve({ code, text: soFar() }), reject);
    });
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) {
      await killTree(child.pid);
    }
  }
}
