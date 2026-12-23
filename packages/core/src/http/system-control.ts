import type { Env, Hono } from 'hono';

import { log } from '../log.ts';
import { Params } from './params.ts';

/** 감시자(systemd `Restart=on-failure`)가 다시 띄우는 종료 코드. 0 이면 다시 뜨지 않는다. */
export const EXIT_RESTART = 10;
/** 응답이 나간 뒤에 끝내려고 잠깐 기다린다. */
export const EXIT_DELAY_MS = 400;

export interface SystemControl {
  /** 종료 코드 10 으로 끝나면 다시 띄워 주는 감시자가 있는가(`platform/run-mode.ts` 의 `supervised`). */
  readonly supervised: boolean;
  /** 돌고 있는 작업 수. 0 이 아니면 재시작을 거부한다(`force=true` 면 강행). */
  busy(): number;
  /** 정리한 뒤 그 코드로 프로세스를 끝낸다(`main.ts` 의 `makeShutdown`). */
  exit(code: number): void;
}

/**
 * 재시작과 종료 라우트 둘을 단다. dev-agent `http/system-routes.ts` 에서 옮겼다(경로, 응답, 글 그대로).
 * - `POST /api/system/restart`: 감시자가 있을 때만. 도는 작업이 있으면 거부하고, `force=true` 면 강행한다.
 * - `POST /api/system/shutdown`: 언제나. 감시자도 다시 띄우지 않는 코드 0 으로 끝난다.
 * - 여러 번 눌러도 한 번만 끝낸다.
 *
 * 둘 다 POST 라 라우터 앞의 `checkAccess` 가 Origin 을 본다. 이 라우트를 접근 보호 없이 달지 않는다.
 */
export function systemControlRoutes<E extends Env>(app: Hono<E>, control: SystemControl): void {
  let exiting = false;
  /** 종료를 한 번만 건다. 이미 걸렸으면 false. */
  const exitLater = (code: number): boolean => {
    if (exiting) {
      return false;
    }
    exiting = true;
    // 보통 타이머(unref 하지 않는다. 끝낼 때까지 프로세스가 살아 있어야 한다)
    setTimeout(() => control.exit(code), EXIT_DELAY_MS);
    return true;
  };

  app.post('/api/system/restart', async (c) => {
    const force = (await Params.of(c.req.raw)).bool('force', false);
    if (!control.supervised) {
      return c.json({ ok: false, result: '감시자 없이 실행 중이라 다시 띄울 수 없습니다. 직접 종료 후 시작하세요.' });
    }
    const busy = control.busy();
    if (busy > 0 && !force) {
      return c.json({ ok: false, result: `작업 중인 세션이 ${busy}건 있습니다. 끝난 뒤 다시 시도하세요.` });
    }
    log.info(`화면 요청으로 재시작합니다(작업 중 ${busy}건)`);
    if (!exitLater(EXIT_RESTART)) {
      return c.json({ ok: true, result: '이미 종료 중입니다.' });
    }
    return c.json({ ok: true, result: '재시작합니다. 10초쯤 뒤 화면이 다시 연결됩니다.' });
  });

  app.post('/api/system/shutdown', (c) => {
    log.info('요청으로 종료합니다');
    if (!exitLater(0)) {
      return c.json({ ok: true, result: '이미 종료 중입니다.' });
    }
    return c.json({ ok: true, result: '종료합니다.' });
  });
}
