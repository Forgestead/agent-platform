import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fileLogPath, log, stopFileLog } from '../log.ts';
import { loopbackGet, type LoopbackResponse } from '../platform/loopback-http.ts';

/**
 * `--check`: 빌드한 실행 파일이 그 OS 에서 뜨는지 스스로 보는 것. dev-agent `main.ts` 에서 옮겼다.
 * 제품은 임시 홈({@link checkHome}), 빈 포트(0), 플랫폼 찾기 끔으로 띄운 뒤 {@link selfCheck} 의 결과로 끝낸다.
 */
export const CHECK_FLAG = '--check';
const CHECK_TIMEOUT_MS = 10_000;

/** 임시 홈을 만들고, 어떻게 끝나든 지운다. */
export function checkHome(name: string): string {
  const home = mkdtempSync(join(tmpdir(), `${name}-check-`));
  process.on('exit', () => {
    // 지운 뒤에 찍히는 줄이 임시 홈을 다시 만들지 않게 파일 로그부터 끈다
    stopFileLog();
    try {
      rmSync(home, { recursive: true, force: true });
    } catch {
      // 못 지워도 종료 코드는 그대로 둔다
    }
  });
  return home;
}

/** 상태 API 와 첫 화면이 답하는지, 로그 파일에 쓰이는지 본다. 하나라도 안 되면 이유를 남기고 false. */
export async function selfCheck(port: number): Promise<boolean> {
  try {
    const status = await get(port, '/api/system/status');
    if (status.status !== 200) {
      log.error(`상태 API 가 ${status.status} 로 답했습니다.`);
      return false;
    }
    console.log(status.body);
    const page = await get(port, '/');
    if (page.status !== 200 || !page.body.includes('id="root"')) {
      log.error(`첫 화면이 뜨지 않습니다(${page.status}). 화면 앱을 넣지 않은 빌드인지 보세요.`);
      return false;
    }
    log.info('기동 확인: 상태 API 와 첫 화면이 답했습니다.');
    const file = fileLogPath();
    if (file === null || !existsSync(file)) {
      log.error('로그 파일에 쓰지 못했습니다.');
      return false;
    }
    return true;
  } catch (e) {
    log.error(`기동 확인 실패: ${(e as Error).message}`);
    return false;
  }
}

async function get(port: number, path: string): Promise<LoopbackResponse> {
  const abort = new AbortController();
  const timer = setTimeout(
    () => abort.abort(new Error(`${path} 가 ${CHECK_TIMEOUT_MS / 1000}초 안에 답하지 않았습니다.`)),
    CHECK_TIMEOUT_MS,
  );
  try {
    return await loopbackGet(port, path, abort.signal);
  } finally {
    clearTimeout(timer);
  }
}
