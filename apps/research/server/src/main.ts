import { join } from 'node:path';

import { CHECK_FLAG, checkHome, selfCheck } from '@forgestead/agent-core/boot/self-check.ts';
import { makeShutdown } from '@forgestead/agent-core/boot/shutdown.ts';
import { exitOnUnhandled, listenOrExit, openOrExit } from '@forgestead/agent-core/boot/startup.ts';
import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { embeddedStatic } from '@forgestead/agent-core/http/embedded-static.ts';
import { fileLogPath, log, startFileLog } from '@forgestead/agent-core/log.ts';
import { announcePlatform } from '@forgestead/agent-core/platform/peers.ts';
import { knownPlan } from '@forgestead/agent-core/usage/known-plan.ts';

import { APP_NAME, DEFAULT_PORT, LOG_FILE } from './app-info.ts';
import { ensureEnvFile, ENV_FILE } from './boot/env-template.ts';
import { appProgram } from './boot/program.ts';
import { createServices } from './boot/services.ts';
import { ENV_KEYS, loadConfig } from './config/config.ts';
import { researchSelf } from './config/peers.ts';
import { openResearchDatabase } from './db/open.ts';
import { createHandler } from './http/app.ts';
import { STALE_RUN_TEMP_MS } from './jobs/kinds.ts';
import { sweepStaleRunTempDirs } from './jobs/run-temp.ts';

/**
 * 진입점. 홈은 실행한 현재 디렉터리(`bun run dev` 면 `server/`)다. 로그는 표준 출력과 홈의 `logs/research-agent.log`.
 * 포트를 먼저 잡고 DB 를 연다(같은 홈에서 이미 도는 인스턴스가 있으면 포트에서 멈춘다).
 * `--check` 는 임시 홈과 빈 포트로 떠서 스스로 확인하고 끝낸다(빌드한 실행 파일의 기동 확인).
 * 뜨면 알림 폴더(`~/.forgestead/run`)에 자기 주소를 적고 끝낼 때 지운다. 다른 제품의 「플랫폼 전환」 메뉴가 이것으로 찾는다.
 */
async function main(): Promise<void> {
  // 가장 먼저 잡는다. 늦으면 그 사이 바꿔 넣은 실행 파일이 기준이 되어 「재시작 적용」이 뜨지 않는다
  const program = appProgram();
  const checkOnly = process.argv.includes(CHECK_FLAG);
  const home = checkOnly ? checkHome('research-agent') : process.cwd();
  startFileLog(home, { file: LOG_FILE });
  exitOnUnhandled();

  ensureEnvFile(home);
  const loaded = loadConfig(process.env, readEnvFile(join(home, ENV_FILE)), home);
  // 확인용 인스턴스는 다른 플랫폼에 알리지도 찾지도 않는다
  const config = checkOnly ? { ...loaded, peers: { ...loaded.peers, enabled: false } } : loaded;
  const listener = listenOrExit(checkOnly ? 0 : config.port, {
    inUseHint: `실행 중인 ${APP_NAME}를 종료하거나 .env의 ${ENV_KEYS.port}를 바꾸세요(기본 ${DEFAULT_PORT}).`,
  });
  const database = openOrExit(() => openResearchDatabase(home));

  const services = createServices({ ...config, port: listener.port }, database, {
    program,
    plan: knownPlan({ executable: config.claudeExecutable, ghConfigPrefix: 'research-agent-gh-' }),
  });
  services.start();
  // 샌드박스를 띄울 수 없는 PC(Windows, Linux 에 bubblewrap·socat 없음)면 「실행」과 실험 실행이 꺼진 까닭을 남긴다
  const runBlocked = services.experiments.runBlockedReason();
  if (runBlocked !== null) {
    log.warn(runBlocked);
  }
  // 앞 프로세스가 실행 도중 죽어 남긴 실행의 임시 폴더(/tmp/ra-XXXXXX)를 치운다. 도는 실행의 폴더는 상한보다 젊다
  const swept = sweepStaleRunTempDirs(STALE_RUN_TEMP_MS);
  if (swept.length > 0) {
    log.info(`남은 실행 임시 폴더 ${swept.length}개를 지웠습니다.`);
  }
  listener.serve(createHandler(services, (code) => stop(code)));
  // 요청을 받기 시작한 뒤에 알린다(다른 제품이 알림을 보자마자 확인 호출을 한다). 알림에는 실제로 연 포트를 적는다
  const announced = announcePlatform(researchSelf(config.version, listener.port), config.peers);
  // 정리 단계를 거치지 않고 끝나는 길(처리되지 않은 예외의 process.exit)에서도 알림 파일을 지운다
  process.on('exit', () => announced.close());

  // 단계 하나가 실패해도 다음 단계를 돌리고, 15초 안에 끝나지 않아도 요청한 코드로 끝낸다(core makeShutdown)
  const shutdown = makeShutdown(
    [
      // 먼저 알림을 지운다: 정리하는 동안 다른 제품의 전환 메뉴에 떠 있는 것으로 보이지 않게
      { name: '플랫폼 알림', run: () => announced.close() },
      { name: '작업 줄', run: () => services.stop() },
      { name: '서버', run: () => listener.server.stop(true) },
      { name: 'DB', run: () => database.close() },
    ],
    (code) => process.exit(code),
  );
  const stop = (code: number) => {
    log.info('끕니다: 도는 작업을 멈추고 DB 를 닫습니다.');
    void shutdown(code);
  };
  if (checkOnly) {
    await shutdown((await selfCheck(listener.port)) ? 0 : 1);
  }
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));
  // SIGHUP 처리기는 달지 않는다. 달면 nohup 이 맡겨 둔 무시 설정을 덮어써, nohup 으로 띄운 서버가 터미널을 닫을 때 꺼진다.
  // 터미널을 닫아 끝나면 알림(research.json)이 남지만, 다른 제품은 죽은 pid 로 꺼짐 처리하고 다음 기동이 덮어쓴다

  const logFile = fileLogPath();
  log.info(
    `${APP_NAME} ${config.version}: http://127.0.0.1:${listener.port}/ (홈: ${home}${logFile === null ? '' : `, 로그: ${logFile}`})`,
  );
  if (config.staticDir === null && embeddedStatic() === null) {
    log.warn('화면 파일 폴더를 찾지 못했습니다. API 만 동작합니다.');
  }
}

await main();
