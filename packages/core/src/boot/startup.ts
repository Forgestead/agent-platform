import { type Handler, listen, type Listener, type ListenOptions, PortInUseError } from '../http/listen.ts';
import { log } from '../log.ts';

/**
 * 제품 진입점(`main.ts`)이 함께 쓰는 기동 부품. dev, research, video 의 `main.ts` 에 복사돼 있던 것을 옮겼다(동작 그대로).
 * 끝내는 함수(`exit`)는 시험이 바꾼다. 기본은 `process.exit`.
 */
export type Exit = (code: number) => never;

const processExit: Exit = (code) => process.exit(code);

/** 처리되지 않은 오류: 스택(없으면 글)을 로그에 남기고 1 로 끝낸다. 남기다 실패해도 끝낸다(처리기 안에서 던지지 않는다). */
export function fatal(kind: string, reason: unknown, exit: Exit = processExit): never {
  try {
    const detail = reason instanceof Error ? (reason.stack ?? `${reason.name}: ${reason.message}`) : String(reason);
    log.error(`${kind}로 끝냅니다: ${detail}`);
  } catch {
    // 끝내는 것이 먼저다
  }
  return exit(1);
}

/**
 * 처리되지 않은 예외와 거부도 스택을 로그 파일에 남기고 1 로 끝내게 한다(처리기가 없을 때 Bun 도 1 로 끝낸다 — dev 실측).
 * 파일 로그(`startFileLog`)를 켠 바로 뒤에 부른다.
 */
export function exitOnUnhandled(exit: Exit = processExit): void {
  process.on('uncaughtException', (e) => fatal('처리되지 않은 예외', e, exit));
  process.on('unhandledRejection', (reason) => fatal('처리되지 않은 거부', reason, exit));
}

export interface ListenOrExitOptions extends ListenOptions {
  /** 처음부터 붙일 요청 처리기(없으면 나중에 `serve`). */
  readonly handler?: Handler;
  /**
   * 포트를 이미 쓸 때 로그의 뒤에 붙일 안내. 예: `실행 중인 Research Agent 를 끄거나 .env 의 RESEARCH_AGENT_PORT 를 바꾸세요.`
   * 없으면 「포트 N 을 이미 쓰고 있습니다.」만 남긴다.
   */
  readonly inUseHint?: string;
  readonly exit?: Exit;
}

/**
 * 포트를 잡는다(`http/listen.ts` 의 `listen`). 이미 쓰는 포트면 안내를 로그에 남기고 1 로 끝낸다. 다른 오류는 그대로 던진다.
 * 제품은 포트를 DB 보다 먼저 잡는다 — 같은 홈에서 이미 도는 인스턴스가 있으면 포트에서 멈추므로 그 DB 를 건드리지 않는다.
 */
export function listenOrExit(port: number, options: ListenOrExitOptions = {}): Listener {
  const { handler, inUseHint, exit = processExit, ...listenOptions } = options;
  try {
    return listen(port, handler, listenOptions);
  } catch (e) {
    if (e instanceof PortInUseError) {
      log.error(inUseHint === undefined ? e.message : `${e.message} ${inUseHint}`);
      return exit(1);
    }
    throw e;
  }
}

/** DB 를 연다(제품의 여는 함수 `open`). 열지 못하면 까닭을 로그에 남기고 1 로 끝낸다. */
export function openOrExit<T>(open: () => T, exit: Exit = processExit): T {
  try {
    return open();
  } catch (e) {
    log.error(`DB 를 열지 못했습니다: ${(e as Error).message}`);
    return exit(1);
  }
}
