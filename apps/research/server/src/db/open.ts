import { type AppDatabase, openDatabase, openMemoryDatabase } from '@forgestead/agent-core/db/database.ts';

import { APP_NAME, DB_BACKUP_FILE, DB_FILE } from '../app-info.ts';
import { MIGRATIONS } from './migrations/index.ts';
import * as schema from './schema.ts';

export type Schema = typeof schema;
export type ResearchDatabase = AppDatabase<Schema>;
export type ResearchDb = ResearchDatabase['db'];

/** 홈 폴더의 `research-agent.db` 를 열고(없으면 만든다) 마이그레이션을 적용한다. */
export function openResearchDatabase(home: string): ResearchDatabase {
  return openDatabase(home, { schema, migrations: MIGRATIONS, appName: APP_NAME, file: DB_FILE, backupFile: DB_BACKUP_FILE });
}

/** 메모리 DB(시험용). */
export function openResearchMemoryDatabase(): ResearchDatabase {
  return openMemoryDatabase({ schema, migrations: MIGRATIONS, appName: APP_NAME });
}
