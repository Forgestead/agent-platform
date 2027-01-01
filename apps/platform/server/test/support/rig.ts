import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { AgentStore } from '../../src/agents/agent-store.ts';
import { harness } from '../../src/agents/harness.ts';
import type { RunState } from '../../src/api/platforms.ts';
import { Claude } from '../../src/claude.ts';
import { createHandler } from '../../src/http/app.ts';
import { Notices } from '../../src/notices.ts';
import { Overview } from '../../src/overview.ts';
import { Pacer } from '../../src/pace/pacer.ts';
import { Installer } from '../../src/platforms/installer.ts';
import { Manifests, type ReadJson } from '../../src/platforms/manifests.ts';
import { type FindProgram, findPrograms } from '../../src/platforms/programs.ts';
import type { Releases } from '../../src/platforms/releases.ts';
import { Supervisor, TIMING } from '../../src/platforms/supervisor.ts';
import { receivers } from '../../src/receivers.ts';
import { Search } from '../../src/search.ts';
import { SettingsStore } from '../../src/settings.ts';
import { testHub } from '../mobile/support/hub.ts';

const SCRIPT = join(import.meta.dir, 'fake-platform.ts');
export const PORT = 8700;
export const ORIGIN = `http://127.0.0.1:${PORT}`;

export interface RigOptions {
  readonly installed?: readonly PlatformId[];
  readonly env?: Readonly<Record<string, string>>;
  readonly read?: ReadJson;
  readonly releases?: Releases | null;
  /** 설치한 실행 파일을 진짜 틀처럼 찾는다 */
  readonly real?: boolean;
}

/** 임시 홈과 임시 알림 폴더에서 도는 틀. 플랫폼은 진짜 자식 프로세스(fake-platform.ts)다. */
export function rig({ installed = ['dev'], env = {}, read, releases = null, real = false }: RigOptions = {}) {
  const home = mkdtempSync(join(tmpdir(), 'platform-'));
  const runDir = join(home, 'run');
  const settings = new SettingsStore(home);
  const notices = new Notices(home);
  const childEnv = { ...cleanEnv(), FORGESTEAD_RUN_DIR: runDir, ...env };
  const command = (id: PlatformId): string[] => [process.execPath, '--no-env-file', SCRIPT, id];
  const find: FindProgram = real ? findPrograms(home, null) : (id) => (installed.includes(id) ? { command: command(id), cwd: home } : null);
  const timing = { ...TIMING, watchMs: 50, pollMs: 20, startLimitMs: 10_000, stopLimitMs: 5_000, backoffMs: [10, 10] };
  const supervisor = new Supervisor({ find, peers: { runDir, enabled: true }, settings, notices, env: childEnv, timing });
  const manifests = new Manifests(read);
  const overview = new Overview(() => supervisor.list(), manifests, notices, read);
  const search = new Search(() => supervisor.list(), manifests, read);
  const pacer = new Pacer({ home, runDir, settings, list: () => supervisor.list(), ...(read === undefined ? {} : { read }) });
  const agents = new AgentStore(home, runDir);
  const installer = new Installer({ dir: home, supervisor, notices, releases, version: '1.0.0' });
  const handler = createHandler({
    supervisor,
    overview,
    search,
    receivers: (kind) => receivers(supervisor.list(), manifests, kind, read),
    pacer,
    agents,
    harness: () => harness(supervisor.list(), manifests, read),
    claude: new Claude({
      locate: () => '/bin/claude',
      version: () => Promise.resolve('2.1.0'),
      auth: () => Promise.resolve('{"loggedIn":false}'),
      now: Date.now,
    }),
    mobile: testHub().manage,
    installer,
    access: { allowedOrigins: [], allowedHosts: new Set(), port: PORT },
  });
  const outside: ReturnType<typeof Bun.spawn>[] = [];
  return {
    home,
    runDir,
    pacer,
    agents,
    handler,
    settings,
    notices,
    supervisor,
    installer,
    call: (path: string, init: RequestInit = {}) => handler(new Request(`${ORIGIN}${path}`, init)),
    /** 화면이 보내는 것처럼 */
    post: (path: string, init: RequestInit = {}) =>
      handler(new Request(`${ORIGIN}${path}`, { method: 'POST', ...init, headers: { ...init.headers, Origin: ORIGIN } })),
    /** 사람이 터미널에서 따로 띄운다 */
    spawnOutside: (id: PlatformId): void => {
      outside.push(Bun.spawn(command(id), { cwd: home, env: childEnv, stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' }));
    },
    until: async (id: PlatformId, state: RunState): Promise<void> => {
      const limit = Date.now() + 10_000;
      while (supervisor.view(id).state !== state) {
        if (Date.now() > limit) {
          throw new Error(`${state} 를 기다렸지만 ${supervisor.view(id).state} 입니다.`);
        }
        await Bun.sleep(10);
      }
    },
    close: async (): Promise<void> => {
      await installer.close();
      await pacer.close();
      await supervisor.close();
      outside.forEach((p) => p.kill());
      await Promise.all(outside.map((p) => p.exited));
      await agents.flush();
      await settings.flush();
      await notices.flush();
      rmSync(home, { recursive: true, force: true });
    },
  };
}
