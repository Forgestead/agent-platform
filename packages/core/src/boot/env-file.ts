import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '../log.ts';

/** 홈의 설정 파일 이름. */
export const ENV_FILE = '.env';

/**
 * 홈에 `.env` 가 없으면 제품의 틀(`template`)로 만든다(첫 기동). 이미 있으면 건드리지 않는다. 만들었으면 true.
 * 토큰이 들어갈 수 있는 파일이라 소유자만 읽고 쓰게(600) 만든다(Windows 에는 해당 없음).
 * 만들지 못해도 던지지 않는다 — 기동은 계속한다(설정 없이도 뜬다).
 *
 * 제품은 틀을 글로 불러와 넘긴다: `import TEMPLATE from './env.template' with { type: 'text' }` 뒤 `ensureEnvFile(home, TEMPLATE)`.
 * dev, research, video 의 `boot/env-template.ts` 에 같은 코드가 있던 것을 옮겼다(동작 그대로).
 */
export function ensureEnvFile(home: string, template: string, fileName: string = ENV_FILE): boolean {
  const file = join(home, fileName);
  if (existsSync(file)) {
    return false;
  }
  try {
    writeFileSync(file, template, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    chmodSync(file, 0o600);
    log.info(`설정 파일 틀을 만들었습니다: ${file}`);
    return true;
  } catch (e) {
    log.warn(`설정 파일 틀을 만들지 못했습니다: ${(e as Error).message}`);
    return false;
  }
}
