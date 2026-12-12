import { type AppDatabase, openDatabase, openMemoryDatabase } from '@forgestead/agent-core/db/database.ts';

import { MIGRATIONS } from './migrations/index.ts';
import * as schema from './schema.ts';

export type VideoSchema = typeof schema;
export type VideoDatabase = AppDatabase<VideoSchema>;

export const DB_FILE = 'video-agent.db';
export const DB_BACKUP_FILE = 'video-agent.db.before-upgrade';
export const APP_NAME = 'Video Agent';

/** 홈의 `video-agent.db` 를 열고 마이그레이션을 적용한다(쓰던 DB 를 올릴 때는 사본을 남긴다 — core). */
export function openVideoDatabase(home: string): VideoDatabase {
  return openDatabase(home, { schema, migrations: MIGRATIONS, appName: APP_NAME, file: DB_FILE, backupFile: DB_BACKUP_FILE });
}

/** 메모리 DB(시험·smoke 용). 닫으면 사라진다. */
export function openVideoMemoryDatabase(): VideoDatabase {
  return openMemoryDatabase({ schema, migrations: MIGRATIONS, appName: APP_NAME });
}
