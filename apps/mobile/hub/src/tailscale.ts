import { existsSync } from 'node:fs';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import type { TailscaleResult } from './api/hub.ts';
import { isLoopback, type ExternalListen } from './config.ts';

/**
 * 관리 화면의 「Tailscale 로 연결」. `tailscale serve` 로 허브의 밖 리스너를 내 테일넷 안의 HTTPS 주소에 잇는다.
 * 인증서는 Tailscale 이 만든다. 인터넷에 여는 `funnel` 은 쓰지 않는다. 사람이 단추를 눌렀을 때만 돈다.
 */

export interface CommandOutput {
  readonly code: number | null;
  /** 표준 출력과 표준 오류를 이은 글 */
  readonly text: string;
}

export type RunTailscale = (args: readonly string[]) => Promise<CommandOutput>;

const TIMEOUT_MS = 20_000;
/** HTTPS 포트 후보. 앞의 것을 다른 서비스가 쓰고 있으면 다음 것을 쓴다 */
const PORTS = [443, 8443, 10000] as const;
const CONSENT_LINK = /https:\/\/login\.tailscale\.com\/\S+/;

const BINARIES = [
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/opt/homebrew/bin/tailscale',
  '/usr/local/bin/tailscale',
  'C:\\Program Files\\Tailscale\\tailscale.exe',
];

/** 설치된 Tailscale CLI. 없으면 null */
export function findTailscale(): RunTailscale | null {
  const bin = Bun.which('tailscale') ?? BINARIES.find((p) => existsSync(p));
  return bin === undefined ? null : (args) => run(bin, args);
}

async function run(bin: string, args: readonly string[]): Promise<CommandOutput> {
  // macOS 앱의 실행 파일은 이 변수가 있어야 화면 없이 명령으로 돈다
  const child = Bun.spawn([bin, ...args], {
    env: { ...cleanEnv(), TAILSCALE_BE_CLI: '1' },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
  try {
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { code: await child.exited, text: `${out}\n${err}`.trim() };
  } finally {
    clearTimeout(timer);
  }
}

export async function connectTailscale(exec: RunTailscale | null, listen: ExternalListen | null): Promise<TailscaleResult> {
  if (exec === null) {
    return fail('이 PC 에서 Tailscale 을 찾지 못했습니다. 먼저 설치하고 로그인하세요.', 'https://tailscale.com/download');
  }
  if (listen === null || !isLoopback(listen.host)) {
    return fail('밖 리스너가 이 PC(127.0.0.1)에 붙어 있어야 합니다. .env 의 MOBILE_HUB_LISTEN 을 비우고 허브를 다시 띄우세요.');
  }
  const status = json<{ BackendState?: unknown; Self?: { DNSName?: unknown } }>(await exec(['status', '--json']));
  if (status?.BackendState !== 'Running') {
    return fail('Tailscale 이 꺼져 있거나 로그인하지 않았습니다. Tailscale 을 켜고 로그인한 뒤 다시 누르세요.');
  }
  const name = typeof status.Self?.DNSName === 'string' ? status.Self.DNSName.replace(/\.$/, '') : '';
  if (name === '') {
    return fail('이 PC 의 Tailscale 이름을 알 수 없습니다. Tailscale 관리 화면에서 MagicDNS 를 켜세요.', 'https://login.tailscale.com/admin/dns');
  }
  const target = `http://127.0.0.1:${listen.port}`;
  const serving = json<ServeConfig>(await exec(['serve', 'status', '--json'])) ?? {};
  const port = PORTS.find((p) => free(serving, name, p, target));
  if (port === undefined) {
    return fail('Tailscale 의 HTTPS 포트(443, 8443, 10000)를 다른 서비스가 모두 쓰고 있습니다.');
  }
  const out = await exec(['serve', '--bg', '--yes', `--https=${port}`, target]);
  if (out.code !== 0) {
    const link = CONSENT_LINK.exec(out.text)?.[0];
    return link === undefined
      ? fail(`Tailscale 이 연결하지 못했습니다: ${out.text.slice(0, 300) || '이유를 알리지 않았습니다.'}`)
      : fail('테일넷에서 HTTPS 를 처음 켭니다. 링크를 열어 허락한 뒤 다시 누르세요.', link);
  }
  const publicUrl = `https://${name}${port === 443 ? '' : `:${port}`}`;
  return { ok: true, publicUrl, result: `${publicUrl} 로 연결했습니다.` };
}

interface ServeConfig {
  readonly TCP?: Readonly<Record<string, unknown>>;
  readonly Web?: Readonly<Record<string, { readonly Handlers?: Readonly<Record<string, { readonly Proxy?: unknown }>> }>>;
}

/** 그 포트가 비었거나 이미 허브를 가리킨다. 다른 서비스가 쓰는 포트는 덮어쓰지 않는다. */
function free(config: ServeConfig, name: string, port: number, target: string): boolean {
  const handlers = config.Web?.[`${name}:${port}`]?.Handlers;
  if (handlers === undefined) {
    return config.TCP?.[String(port)] === undefined;
  }
  return Object.keys(handlers).length === 1 && handlers['/']?.Proxy === target;
}

function fail(result: string, link?: string): TailscaleResult {
  return { ok: false, result, ...(link === undefined ? {} : { link }) };
}

function json<T>(out: CommandOutput): T | null {
  const start = out.text.indexOf('{');
  const end = out.text.lastIndexOf('}');
  try {
    return start < 0 ? null : (JSON.parse(out.text.slice(start, end + 1)) as T);
  } catch {
    return null;
  }
}
