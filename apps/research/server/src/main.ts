import { join } from 'node:path';

import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { type Listener, listen, PortInUseError } from '@forgestead/agent-core/http/listen.ts';
import { fileLogPath, log, startFileLog } from '@forgestead/agent-core/log.ts';

import { APP_NAME, DEFAULT_PORT, LOG_FILE } from './app-info.ts';
import { ENV_FILE, ensureEnvFile } from './boot/env-template.ts';
import { createServices } from './boot/services.ts';
import { ENV_KEYS, loadConfig } from './config/config.ts';
import { openResearchDatabase, type ResearchDatabase } from './db/open.ts';
import { createHandler } from './http/app.ts';

/**
 * 진입점. 홈은 실행한 현재 디렉터리(`bun run dev` 면 `server/`)다. 로그는 표준 출력과 홈의 `logs/research-agent.log`.
 * 포트를 먼저 잡고 DB 를 연다(같은 홈에서 이미 도는 인스턴스가 있으면 포트에서 멈춘다).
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

  const services = createServices(database.db, { model: config.model, effort: config.effort, executable: config.claudeExecutable });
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
    }),
  );

  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) {
      return;
    }
    stopping = true;
    log.info('끕니다: 도는 작업을 멈추고 DB 를 닫습니다.');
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
