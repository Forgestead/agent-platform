import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { DB_FILE } from '../app-info.ts';

/** 소스 기준 폴더(`server/`). `bun run dev` 는 여기서 돌아 보통 홈과 같다. */
export const SOURCE_HOME = resolve(import.meta.dir, '../..');

/**
 * 홈(실행한 현재 폴더)에 DB 가 없는데 소스 기준 폴더에는 있으면 경고 글, 아니면 null.
 * 저장소 루트나 다른 폴더에서 `bun server/src/main.ts` 로 켜면 빈 DB, 새 `.env`, 빈 `projects/` 로 조용히 시작하고
 * 화면은 정상이라 알아채기 어렵다. 홈 규칙(현재 폴더)은 dev, research 와 같게 두고 알리기만 한다.
 */
export function misplacedHomeWarning(home: string, sourceHome: string = SOURCE_HOME): string | null {
  if (existsSync(join(home, DB_FILE)) || !existsSync(join(sourceHome, DB_FILE))) {
    return null;
  }
  return (
    `홈 ${home} 에 ${DB_FILE} 가 없어 빈 DB 로 시작합니다. 쓰던 데이터(DB, .env, projects/)는 ${sourceHome} 에 있습니다. ` +
    '그 데이터를 쓰려면 끄고 그 폴더에서 bun run dev 로 다시 켜세요(홈은 실행한 현재 폴더입니다).'
  );
}
