import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';

import { type AppDatabase, openMemoryDatabase } from '../../src/db/database.ts';
import type { Migration } from '../../src/db/migrate.ts';
import * as jobsSchema from '../../src/jobs/schema.ts';

/**
 * 작업 줄 시험용 메모리 DB. 제품처럼 `jobs/schema.ts` 를 스키마에 넣고, 마이그레이션 SQL 은 drizzle-kit 으로 그 자리에서 만든다
 * (제품은 `drizzle-kit generate` 로 파일을 만든다 — 같은 SQL 이다).
 */
let migrations: Promise<readonly Migration[]> | null = null;

export function jobsMigrations(): Promise<readonly Migration[]> {
  migrations ??= (async () => {
    const empty = await generateSQLiteDrizzleJson({});
    const current = await generateSQLiteDrizzleJson(jobsSchema, empty.id);
    const statements = await generateSQLiteMigration(empty, current);
    return [{ tag: '0000_jobs', sql: statements.join('\n--> statement-breakpoint\n') }];
  })();
  return migrations;
}

export type JobsDatabase = AppDatabase<typeof jobsSchema>;

export async function openJobsDatabase(): Promise<JobsDatabase> {
  return openMemoryDatabase({ schema: jobsSchema, migrations: await jobsMigrations() });
}
