import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import type { Manifest } from '@forgestead/contract/manifest.ts';

const ROOT = join(import.meta.dir, '..', '..');

/** 통합 틀과 고른 플랫폼만 있는 폴더. 나머지 플랫폼은 코드가 아예 없다. */
function treeOf(ids: readonly PlatformId[]): string {
  const root = mkdtempSync(join(tmpdir(), 'agent-platform-only-'));
  const servers = ['platform', ...ids].map((id) => `apps/${id}/server`);
  const listed = Bun.spawnSync(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', ...servers], { cwd: ROOT });
  if (!listed.success) {
    throw new Error(`git ls-files 실패: ${listed.stderr.toString()}`);
  }
  for (const f of listed.stdout.toString().split('\0')) {
    if (f !== '' && existsSync(join(ROOT, f))) {
      mkdirSync(dirname(join(root, f)), { recursive: true });
      cpSync(join(ROOT, f), join(root, f));
    }
  }
  for (const dir of ['.', ...servers]) {
    const modules = join(ROOT, dir, 'node_modules');
    if (existsSync(modules)) {
      symlinkSync(modules, join(root, dir, 'node_modules'));
    }
  }
  return root;
}

/** 지금 비어 있는 포트들. 한꺼번에 잡았다가 놓아 서로 겹치지 않는다. */
async function freePorts(count: number): Promise<number[]> {
  const servers = Array.from({ length: count }, () => createServer());
  await Promise.all(servers.map((s) => new Promise<void>((done) => s.listen(0, '127.0.0.1', done))));
  const ports = servers.map((s) => (s.address() as { port: number }).port);
  await Promise.all(servers.map((s) => new Promise((done) => s.close(done))));
  return ports;
}

export interface OverviewRow {
  readonly id: PlatformId;
  readonly state: string;
  readonly problem: string | null;
  readonly status: { readonly health: { readonly state: string } } | null;
}

/** 진짜 틀을 진짜 플랫폼과 함께 띄운 것. 사람이 쓰는 플랫폼은 찾지도 건드리지도 않는다(알림 폴더와 홈이 임시다). */
export class RunningShell {
  readonly #root: string;
  readonly #child: Bun.Subprocess;
  readonly #log: Promise<string>;
  readonly url: string;

  private constructor(root: string, child: Bun.Subprocess<'ignore', 'pipe', 'inherit'>, url: string) {
    this.#root = root;
    this.#child = child;
    this.#log = new Response(child.stdout).text();
    this.url = url;
  }

  static async start(ids: readonly PlatformId[]): Promise<RunningShell> {
    const root = treeOf(ids);
    const [port, phone, dev, research, video] = await freePorts(5);
    const child = Bun.spawn([process.execPath, '--no-env-file', 'run', 'src/main.ts'], {
      cwd: join(root, 'apps', 'platform', 'server'),
      env: cleanEnv({
        AGENT_PLATFORM_HOME: join(root, 'home'),
        AGENT_PLATFORM_PORT: String(port),
        AGENT_PLATFORM_PHONE_PORT: String(phone),
        FORGESTEAD_RUN_DIR: join(root, 'run'),
        DEV_AGENT_PORT: String(dev),
        RESEARCH_AGENT_PORT: String(research),
        VIDEO_AGENT_PORT: String(video),
      }),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'inherit',
    });
    return new RunningShell(root, child, `http://127.0.0.1:${port}`);
  }

  /** 틀이나 플랫폼(`/dev/api/…`)의 답 */
  async json<T>(path: string): Promise<T> {
    const res = await fetch(`${this.url}${path}`);
    if (!res.ok) {
      throw new Error(`${path}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
    return (await res.json()) as T;
  }

  /** 화면의 활성화 스위치처럼 부른다 */
  async setEnabled(id: PlatformId, enabled: boolean): Promise<number> {
    const res = await fetch(`${this.url}/api/platforms/${id}`, {
      method: 'PUT',
      headers: { origin: this.url, 'content-type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    return res.status;
  }

  async rows(): Promise<ReadonlyMap<PlatformId, OverviewRow>> {
    const { platforms } = await this.json<{ readonly platforms: readonly OverviewRow[] }>('/api/overview');
    return new Map(platforms.map((p) => [p.id, p]));
  }

  /** 고른 플랫폼이 모두 다 뜰 때까지 */
  async ready(ids: readonly PlatformId[], limitMs = 60_000): Promise<void> {
    const until = Date.now() + limitMs;
    for (;;) {
      const rows = await this.rows().catch(() => null);
      if (rows !== null && ids.every((id) => rows.get(id)?.state === 'running')) {
        return;
      }
      if (Date.now() > until || this.#child.exitCode !== null) {
        const seen = JSON.stringify([...(rows?.values() ?? [])]);
        this.#child.kill();
        throw new Error(`플랫폼이 다 뜨지 않았습니다: ${seen}\n${(await this.#log).slice(-4000)}`);
      }
      await Bun.sleep(200);
    }
  }

  manifest(id: PlatformId): Promise<Manifest> {
    return this.json<Manifest>(`/${id}/api/shell/manifest`);
  }

  async stop(): Promise<void> {
    this.#child.kill();
    await this.#child.exited;
    rmSync(this.#root, { recursive: true, force: true });
  }
}
