/** 요청 처리기(제품의 Hono 앱이면 `app.fetch`). */
export type Handler = (req: Request) => Response | Promise<Response>;

/** 포트를 이미 다른 프로세스가 쓰고 있다. */
export class PortInUseError extends Error {
  constructor(readonly port: number) {
    super(`포트 ${port} 을 이미 쓰고 있습니다.`);
    this.name = 'PortInUseError';
  }
}

export interface ListenOptions {
  /**
   * 요청 본문 상한(바이트). 넘는 요청은 처리기에 오지 않고 Bun 이 413 으로 답한다.
   * 주지 않으면 Bun 기본값(128MB)이다. multipart 올리기는 파일 크기에 경계와 머리 몫이 더해지므로 여유를 둔다.
   */
  readonly maxRequestBodySize?: number;
}

export interface Listener {
  readonly server: ReturnType<typeof Bun.serve>;
  /** 실제로 연 포트(0 을 주면 빈 포트를 받는다). */
  readonly port: number;
  /** 요청 처리기를 붙인다. 그 전의 요청은 503. */
  serve(handler: Handler): void;
}

/**
 * 포트를 잡는다(127.0.0.1 고정 — 환경변수로 바꾸지 않는다. 밖에서 붙는 길은 접근 보호 설정과 함께 따로 연다).
 * 요청 처리기는 둘째 인자로 바로 주거나, 준비가 끝난 뒤 `serve` 로 붙인다(그 전의 요청은 503).
 *
 * **유휴 제한을 끈다(`idleTimeout: 0`).** Bun 의 기본값은 10초라, 그대로 두면 10초 동안 보낸 것이 없는 연결을 끊는다(실측) —
 * 조용한 실시간 이벤트 연결(ping 은 20초마다)이 끊겨 화면이 「재연결 중」을 오가고, 10초 넘게 걸리는 요청(이슈 스캔·GitHub 조회)은
 * 응답 없이 끊긴다. 이 PC 에서만 붙는 서버라 유휴 연결을 서버가 먼저 끊을 이유가 없다(Java 판도 끊지 않는다).
 *
 * 셋째 인자 `options.maxRequestBodySize` 로 요청 본문 상한을 바꾼다(기본은 Bun 의 128MB). 처리기를 나중에 붙일 때는
 * `listen(port, undefined, { maxRequestBodySize })` 로 부른다.
 */
export function listen(port: number, initial?: Handler, options: ListenOptions = {}): Listener {
  const { maxRequestBodySize } = options;
  if (maxRequestBodySize !== undefined && (!Number.isSafeInteger(maxRequestBodySize) || maxRequestBodySize <= 0)) {
    throw new RangeError(`요청 본문 상한은 양의 정수(바이트)여야 합니다: ${maxRequestBodySize}`);
  }
  let handler: Handler | null = initial ?? null;
  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port,
      idleTimeout: 0,
      ...(maxRequestBodySize === undefined ? {} : { maxRequestBodySize }),
      fetch: (req) => (handler === null ? new Response(null, { status: 503 }) : handler(req)),
    });
  } catch (e) {
    if ((e as { code?: string }).code === 'EADDRINUSE') {
      throw new PortInUseError(port);
    }
    throw e;
  }
  return {
    server,
    port: server.port ?? port,
    serve: (h) => {
      handler = h;
    },
  };
}
