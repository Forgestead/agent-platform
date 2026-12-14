import { join } from 'node:path';

import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { type Listener, listen, PortInUseError } from '@forgestead/agent-core/http/listen.ts';
import { fileLogPath, log, startFileLog } from '@forgestead/agent-core/log.ts';
import { announcePlatform } from '@forgestead/agent-core/platform/peers.ts';

import { APP_NAME, DEFAULT_PORT, LOG_FILE } from './app-info.ts';
import { ENV_FILE, ensureEnvFile } from './boot/env-template.ts';
import { createServices } from './boot/services.ts';
import { ENV_KEYS, loadConfig } from './config/config.ts';
import { researchSelf } from './config/peers.ts';
import { openResearchDatabase, type ResearchDatabase } from './db/open.ts';
import { createHandler } from './http/app.ts';

/**
 * 진입점. 홈은 실행한 현재 디렉터리(`bun run dev` 면 `server/`)다. 로그는 표준 출력과 홈의 `logs/research-agent.log`.
 * 포트를 먼저 잡고 DB 를 연다(같은 홈에서 이미 도는 인스턴스가 있으면 포트에서 멈춘다).
 * 뜨면 알림 폴더(`~/.forgestead/run`)에 자기 주소를 적고 끝낼 때 지운다. 다른 제품의 「플랫폼 전환」 메뉴가 이것으로 찾는다.
 */
function main(): void {
  const home = process.cwd();
  startFileLog(home, { file: LOG_FILE });
  process.on('uncaughtException', (e) => fatal('처리되지 않은 예외', e));
  process.on('unhandledRejection', (reason) => fatal('처리되지 않은 거부', reason));

  ensureEnvFile(home);
  const config = loadConfig(process.env, readEnvFile(join(home, ENV_FILE)), home);
  const listener = listenOrExit(config.port);
  const database = openOrExit(home);

  const services = createServices(database.db, {
    model: config.model,
    effort: config.effort,
    executable: config.claudeExecutable,
    // 샌드박스 셸이 플랫폼 알림 폴더(토큰이 든 세 제품의 알림)를 읽거나 고치지 못하게. 기본 자리(~/.forgestead)는
    // 비밀 자리 목록에도 있다. 홈 밖으로 바꿨을 때도 막으려고 설정값을 넣는다
    shellDenyPaths: [config.peers.runDir],
  });
  // 앞 프로세스에서 끊긴 작업은 닫고(기록 상태도 맞춘다) 줄을 돌린다
  const closed = services.jobs.start();
  if (closed.length > 0) {
    log.warn(`앞 실행에서 끝나지 않은 작업 ${closed.length}개를 닫았습니다.`);
  }
  // 샌드박스를 띄울 수 없는 PC(Windows, Linux 에 bubblewrap·socat 없음)면 「실행」과 실험 실행이 꺼진 까닭을 남긴다
  const runBlocked = services.experiments.runBlockedReason();
  if (runBlocked !== null) {
    log.warn(runBlocked);
  }
  listener.serve(
    createHandler(services, {
      port: listener.port,
      access: config.access,
      staticDir: config.staticDir,
      version: config.version,
      model: config.model,
      peers: config.peers,
    }),
  );
  // 요청을 받기 시작한 뒤에 알린다(다른 제품이 알림을 보자마자 확인 호출을 한다). 알림에는 실제로 연 포트를 적는다
  const announced = announcePlatform(researchSelf(config.version, listener.port), config.peers);
  // 정리 단계를 거치지 않고 끝나는 길(처리되지 않은 예외의 process.exit)에서도 알림 파일을 지운다
  process.on('exit', () => announced.close());

  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) {
      return;
    }
    stopping = true;
    log.info('끕니다: 도는 작업을 멈추고 DB 를 닫습니다.');
    // 먼저 알림을 지운다: 정리하는 동안 다른 제품의 전환 메뉴에 떠 있는 것으로 보이지 않게
    announced.close();
    try {
      await services.jobs.close();
      await listener.server.stop(true);
      database.close();
    } catch (e) {
      log.error(`정리하다 실패했습니다: ${(e as Error).message}`);
    }
    process.exit(code);
  };
  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));
  // SIGHUP 처리기는 달지 않는다. 달면 nohup 이 맡겨 둔 무시 설정을 덮어써, nohup 으로 띄운 서버가 터미널을 닫을 때 꺼진다.
  // 터미널을 닫아 끝나면 알림(research.json)이 남지만, 다른 제품은 죽은 pid 로 꺼짐 처리하고 다음 기동이 덮어쓴다

  const logFile = fileLogPath();
  log.info(`${APP_NAME} ${config.version}: http://127.0.0.1:${listener.port}/ (홈: ${home}${logFile === null ? '' : `, 로그: ${logFile}`})`);
  if (config.staticDir === null) {
    log.warn('화면 파일 폴더를 찾지 못했습니다. API 만 동작합니다.');
  }
}

function fatal(kind: string, reason: unknown): never {
  try {
    const detail = reason instanceof Error ? (reason.stack ?? `${reason.name}: ${reason.message}`) : String(reason);
    log.error(`${kind}로 끝냅니다: ${detail}`);
  } catch {
    // 끝내는 것이 먼저다
  }
  process.exit(1);
}

function listenOrExit(port: number): Listener {
  try {
    return listen(port);
  } catch (e) {
    if (e instanceof PortInUseError) {
      log.error(`포트 ${port} 을 이미 쓰고 있습니다. 실행 중인 ${APP_NAME} 를 끄거나 .env 의 ${ENV_KEYS.port} 를 바꾸세요(기본 ${DEFAULT_PORT}).`);
      process.exit(1);
    }
    throw e;
  }
}

function openOrExit(home: string): ResearchDatabase {
  try {
    return openResearchDatabase(home);
  } catch (e) {
    log.error(`DB 를 열지 못했습니다: ${(e as Error).message}`);
    process.exit(1);
  }
}

main();
