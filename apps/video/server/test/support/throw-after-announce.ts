import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `test/peers.test.ts` 가 main.ts 앞에 `--preload` 로 싣는 파일. 알림 파일(`<FORGESTEAD_RUN_DIR>/video.json`)이 생기면
 * 처리되지 않은 예외를 던진다. 정리 단계를 거치지 않고 끝나는 길(main 의 `fatal` -> `process.exit(1)`)에서도
 * 알림 파일이 지워지는지 보려는 것이다.
 */
const file = join(process.env.FORGESTEAD_RUN_DIR ?? '', 'video.json');
const timer = setInterval(() => {
  if (existsSync(file)) {
    clearInterval(timer);
    setTimeout(() => {
      throw new Error('시험용 예외');
    }, 0);
  }
}, 50);
