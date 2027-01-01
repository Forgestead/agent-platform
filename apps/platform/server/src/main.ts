import './reflect-metadata.ts';

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { CHECK_FLAG, checkHome, selfCheck } from '@forgestead/agent-core/boot/self-check.ts';
import { makeShutdown } from '@forgestead/agent-core/boot/shutdown.ts';
import { exitOnUnhandled, listenOrExit } from '@forgestead/agent-core/boot/startup.ts';
import { accessConfig } from '@forgestead/agent-core/http/access-control.ts';
import { log, startFileLog } from '@forgestead/agent-core/log.ts';
import { peerOptionsFromEnv } from '@forgestead/agent-core/platform/peers.ts';

import pkg from '../package.json' with { type: 'json' };
import { AgentStore } from './agents/agent-store.ts';
import { harness } from './agents/harness.ts';
import { Claude, claudeDeps } from './claude.ts';
import { ConfigError, ENV_KEYS, loadConfig } from './config.ts';
import { createHandler } from './http/app.ts';
import { startMobile } from './mobile/start.ts';
import { Notices } from './notices.ts';
import { Overview } from './overview.ts';
import { Pacer } from './pace/pacer.ts';
import { Installer } from './platforms/installer.ts';
import { Manifests } from './platforms/manifests.ts';
import { findPrograms } from './platforms/programs.ts';
import { GitHubReleases } from './platforms/releases.ts';
import { Supervisor, TIMING } from './platforms/supervisor.ts';
import { receivers } from './receivers.ts';
import { Search } from './search.ts';
import { SettingsStore } from './settings.ts';

/** 틀은 크기를 가리지 않고 흘려 보내고, 올릴 수 있는 크기는 플랫폼이 정한다. Bun 의 기본값(128MB)이 먼저 막지 않게만 한다. */
const REQUEST_BODY_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * 통합 틀의 진입점. 플랫폼을 켜고 지켜보며, 주소 하나(`/dev/`, `/research/`, `/video/`)로 이어 준다.
 * `--check` 는 임시 홈과 빈 포트로 떠서 스스로 확인하고 끝낸다. 플랫폼을 찾거나 켜지 않는다.
 */
async function main(): Promise<void> {
  exitOnUnhandled();
  const peers = peerOptionsFromEnv(process.env);
  const checkOnly = process.argv.includes(CHECK_FLAG);
  const loaded = loadConfig(process.env, peers.runDir);
  const config = checkOnly ? { ...loaded, home: checkHome('agent-platform'), port: 0, phonePort: 0 } : loaded;
  const settings = new SettingsStore(config.home);
  const notices = new Notices(config.home);
  startFileLog(config.home, { file: 'agent-platform.log' });
  const listener = listenOrExit(config.port, {
    inUseHint: `이미 켜져 있으면 http://127.0.0.1:${config.port}/을 여세요. 다른 프로그램이 쓰는 포트면 환경변수 ${ENV_KEYS.port}로 바꾸세요.`,
    maxRequestBodySize: REQUEST_BODY_MAX_BYTES,
  });
  const apps = join(import.meta.dir, '..', '..', '..');
  const sourceRoot = existsSync(join(apps, 'platform', 'server')) ? apps : null;
  const supervisor = new Supervisor({
    find: findPrograms(config.platformsDir, sourceRoot),
    peers,
    settings,
    notices,
    // 토큰은 플랫폼에 넘기지 않는다
    env: { ...process.env, [ENV_KEYS.token]: undefined },
  });
  const installer = new Installer({
    dir: config.platformsDir,
    supervisor,
    notices,
    version: pkg.version,
    releases: sourceRoot === null ? new GitHubReleases({ token: config.token }) : null,
  });
  const manifests = new Manifests();
  const pacer = new Pacer({ home: config.home, runDir: peers.runDir, settings, list: () => supervisor.list() });
  const agents = new AgentStore(config.home, peers.runDir);
  const mobile = startMobile({
    home: config.home,
    port: config.phonePort,
    peers,
    manifests,
    installed: () =>
      supervisor
        .list()
        .filter((p) => p.state !== 'missing')
        .map((p) => p.id),
  });
  listener.serve(
    createHandler({
      supervisor,
      overview: new Overview(() => supervisor.list(), manifests, notices),
      search: new Search(() => supervisor.list(), manifests),
      receivers: (kind) => receivers(supervisor.list(), manifests, kind),
      pacer,
      agents,
      harness: () => harness(supervisor.list(), manifests),
      claude: new Claude(claudeDeps(config.claudeExecutable)),
      mobile: mobile.manage,
      installer,
      access: { ...accessConfig(undefined, undefined), port: listener.port },
    }),
  );
  const shutdown = makeShutdown(
    [
      { name: '모바일 연동', run: () => mobile.close() },
      { name: '설치', run: () => installer.close() },
      { name: '사용량 배분', run: () => pacer.close() },
      { name: '플랫폼', run: () => supervisor.close() },
      { name: '에이전트와 팀', run: () => agents.flush() },
      { name: '설정', run: () => settings.flush() },
      { name: '알림', run: () => notices.flush() },
      { name: '서버', run: () => listener.server.stop(true) },
    ],
    (code) => process.exit(code),
    // 플랫폼마다 정리하고 끝날 때까지 기다린다
    2 * TIMING.stopLimitMs,
  );
  if (checkOnly) {
    await shutdown((await selfCheck(listener.port)) ? 0 : 1);
  }
  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));
  log.info(`Forgestead ${pkg.version}: http://127.0.0.1:${listener.port}/ (홈: ${config.home}, 플랫폼: ${config.platformsDir})`);
  await installer.open();
  await pacer.open();
  await agents.open();
  await supervisor.open();
}

try {
  await main();
} catch (e) {
  if (e instanceof ConfigError) {
    log.error(`설정 오류: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
