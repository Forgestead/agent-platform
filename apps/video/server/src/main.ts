import { runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { readEnvFile } from '@forgestead/agent-core/config/env.ts';
import { type Listener, PortInUseError, listen } from '@forgestead/agent-core/http/listen.ts';
import { fileLogPath, log, startFileLog } from '@forgestead/agent-core/log.ts';
import { announcePlatform } from '@forgestead/agent-core/platform/peers.ts';
import { join } from 'node:path';

import { ENV_FILE, ensureEnvFile } from './boot/env-template.ts';
import { misplacedHomeWarning } from './boot/home-check.ts';
import { createServices } from './boot/services.ts';
import { ENV_KEYS, loadConfig } from './config/config.ts';
import { videoSelf } from './config/peers.ts';
import { type VideoDatabase, openVideoDatabase } from './db/open.ts';
import { createHandler } from './http/app.ts';

/** 로그 파일 이름(홈의 `logs/`). */
export const LOG_FILE = 'video-agent.log';
/** 정리가 이보다 오래 걸리면 기다리지 않고 끝낸다. */
const SHUTDOWN_DEADLINE_MS = 15_000;

/**
 * 진입점. 홈은 실행한 현재 폴더다(`bun run dev` 면 `server/`, 설계 7장). DB·로그·`.env`·프로젝트 폴더가 여기 놓인다.
 * 순서: 파일 로그 -> `.env` 틀(없으면 만든다, 600) -> 설정 -> 포트(127.0.0.1) -> DB -> 서비스·작업 줄 -> 요청 받기.
 * 포트를 DB 보다 먼저 잡는다 — 같은 홈에서 이미 도는 인스턴스가 있으면 포트에서 멈추므로 그 DB 를 건드리지 않는다.
 * 요청을 받기 시작하면 알림 폴더(`~/.forgestead/run`)에 자기 주소를 적고 끝낼 때 지운다. 다른 제품의 「플랫폼 전환」
 * 메뉴가 이것으로 찾는다.
 */
async function main(): Promise<void> {
  const home = process.cwd();
  startFileLog(home, { file: LOG_FILE });
  process.on('uncaughtException', (e) => fatal('처리되지 않은 예외', e));
  process.on('unhandledRejection', (reason) => fatal('처리되지 않은 거부', reason));

  // 홈 규칙(현재 폴더)은 dev, research 와 같다. 쓰던 데이터가 소스 기준 폴더에 있는데 다른 곳에서 켰으면 알린다
  const misplaced = misplacedHomeWarning(home);
  if (misplaced !== null) {
    log.warn(misplaced);
  }
  ensureEnvFile(home);
  const config = loadConfig(process.env, readEnvFile(join(home, ENV_FILE)), home);
  const listener = listenOrExit(config.port);
  const database = openOrExit(home);

  const executable = config.claudeExecutable ?? undefined;
  const services = createServices({
    config: { ...config, port: listener.port },
    database,
    runClaude: (request) => runClaude(request, executable === undefined ? {} : { executable }),
  });
  services.start();
  listener.serve(createHandler(services));
  // 요청을 받기 시작한 뒤에 알린다(다른 제품이 알림을 보자마자 확인 호출을 한다). 알림에는 실제로 연 포트를 적는다
  const announced = announcePlatform(videoSelf(config.version, listener.port), config.peers);
  // 정리 단계를 거치지 않고 끝나는 길(처리되지 않은 예외의 process.exit)에서도 알림 파일을 지운다
  process.on('exit', () => announced.close());

  let stopping: Promise<void> | null = null;
  const shutdown = (code: number): Promise<void> => {
    stopping ??= (async () => {
      // 보통 타이머(unref 하지 않는다 — 이 타이머가 끝내기를 맡는다)
      const deadline = setTimeout(() => {
        log.warn('정리가 늦어 그대로 끝냅니다.');
        process.exit(code);
      }, SHUTDOWN_DEADLINE_MS);
      // 알림을 먼저 지운다: 정리하는 동안 다른 제품의 전환 메뉴에 떠 있는 것으로 보이지 않게
      for (const [name, step] of [
        ['플랫폼 알림', () => announced.close()],
        ['작업 줄', () => services.stop()],
        ['서버', () => listener.server.stop(true)],
        ['DB', () => database.close()],
      ] as const) {
        try {
          await step();
        } catch (e) {
          log.warn(`${name} 정리 실패: ${(e as Error).message}`);
        }
      }
      clearTimeout(deadline);
      process.exit(code);
    })();
    return stopping;
  };
  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));
  // SIGHUP 처리기는 달지 않는다: 달면 nohup(SIGHUP 무시)을 덮어써 nohup 으로 띄운 서버가 터미널을 닫을 때 꺼진다.
  // 터미널 창을 닫아 끝나면 알림(video.json)이 남지만, 다른 제품은 죽은 pid 로 꺼짐으로 보고 다음 기동이 덮어쓴다

  const logFile = fileLogPath();
  log.info(`Video Agent ${config.version} — http://127.0.0.1:${listener.port}/ (홈: ${home}${logFile === null ? '' : `, 로그: ${logFile}`})`);
  if (config.staticDir === null) {
    log.warn('화면 파일 폴더(server/static)를 찾지 못했습니다. API 만 동작합니다.');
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

function openOrExit(home: string): VideoDatabase {
  try {
    return openVideoDatabase(home);
  } catch (e) {
    log.error(`DB 를 열지 못했습니다: ${(e as Error).message}`);
    process.exit(1);
  }
}

function listenOrExit(port: number): Listener {
  try {
    return listen(port);
  } catch (e) {
    if (e instanceof PortInUseError) {
      log.error(`포트 ${port} 을 이미 쓰고 있습니다. 실행 중인 Video Agent 를 끄거나 .env 의 ${ENV_KEYS.port} 를 바꾸세요.`);
      process.exit(1);
    }
    throw e;
  }
}

await main();
