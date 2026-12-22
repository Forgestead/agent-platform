import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { accessConfig } from '@forgestead/agent-core/http/access-control.ts';
import { listen } from '@forgestead/agent-core/http/listen.ts';
import { log, startFileLog } from '@forgestead/agent-core/log.ts';
import { peerOptionsFromEnv } from '@forgestead/agent-core/platform/peers.ts';
import pkg from '../package.json' with { type: 'json' };
import { ConfigError, externalUrl, externalWarning, loadConfig } from './config.ts';
import { listenExternal } from './http/external-listen.ts';
import { PeerFinder } from './peers.ts';
import { assembleHub } from './services.ts';
import { connectTailscale, findTailscale } from './tailscale.ts';
import { appBuilt } from './http/web-app.ts';

/**
 * 허브 진입점. 홈은 띄운 폴더(`process.cwd()`)이고, 그 폴더의 `.env` 를 읽는다(OS 환경이 먼저).
 * 로컬 리스너는 core `listen`(127.0.0.1), 밖 리스너(웹앱, 기기 API)는 기본으로 127.0.0.1:8801 이고
 * `tailscale serve` 가 HTTPS 로 거기에 잇는다.
 */
function main(): void {
  const home = process.cwd();
  const envFile = join(home, '.env');
  const fileEnv = existsSync(envFile) ? readEnvFile(envFile) : new Map<string, string>();
  startFileLog(home, { file: 'mobile-hub.log' });
  let config;
  try {
    config = loadConfig(process.env, fileEnv);
  } catch (e) {
    if (e instanceof ConfigError) {
      log.error(`설정 오류: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
  const merged = { ...Object.fromEntries(fileEnv), ...process.env };
  const peerOpts = peerOptionsFromEnv(merged);
  const tls = config.tls !== null;
  const { listen: at } = config;
  const url = externalUrl(config.listen, tls);
  const warning = externalWarning(config.listen, tls);
  const hub = assembleHub({
    version: pkg.version,
    dir: config.dir,
    peers: new PeerFinder({ runDir: peerOpts.runDir, enabled: peerOpts.enabled }),
    access: { ...accessConfig(config.allowedOrigins, config.allowedHosts), port: config.port },
    listenUrl: url,
    listenWarning: warning,
    connectTailscale: () => connectTailscale(findTailscale(), at),
    pushEnabled: config.push,
  });
  const local = listen(config.port, hub.local);
  log.info(`허브 관리 화면: http://127.0.0.1:${local.port}/ (기기 목록 ${config.dir})`);
  if (config.listen !== null) {
    listenExternal(config.listen, hub.device, config.tls);
    log.info(`밖 리스너: ${url}`);
    if (warning !== null) {
      log.warn(warning);
    }
  } else {
    log.info('밖 리스너가 꺼져 있습니다(MOBILE_HUB_LISTEN=off). 폰은 붙을 수 없습니다.');
  }
  if (!appBuilt()) {
    log.warn('웹앱을 아직 빌드하지 않았습니다. `bun run start` 로 띄우면 빌드까지 합니다.');
  }
  if (hub.push !== null) {
    hub.push.start();
    log.info('폰 알림: 켬(알림을 켠 폰에 웹 푸시로 보낸다, 끄려면 MOBILE_HUB_PUSH=off)');
  }
  const stop = (): void => {
    hub.push?.stop();
    void Promise.all([hub.store.flush(), hub.settings.flush()]).finally(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main();
