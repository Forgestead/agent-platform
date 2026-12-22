import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';

import { openMemoryDatabase } from '../../src/db/database.ts';
import * as maintainSchema from '../../src/maintain/schema.ts';

let sql: Promise<string> | null = null;

/** 플랫폼 관리 시험용 메모리 DB(마이그레이션은 drizzle-kit 이 스키마에서 만든다). */
export async function openMaintainDatabase() {
  sql ??= (async () => {
    const empty = await generateSQLiteDrizzleJson({});
    const current = await generateSQLiteDrizzleJson(maintainSchema, empty.id);
    return (await generateSQLiteMigration(empty, current)).join('\n--> statement-breakpoint\n');
  })();
  return openMemoryDatabase({ schema: maintainSchema, migrations: [{ tag: '0000_maintain', sql: await sql }] });
}
