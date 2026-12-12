import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { Migration } from '../../src/db/migrate.ts';

/** DB 시험용 스키마: 테이블 하나(dev 의 notification 처럼 자동 증가 id + 글). */
export const note = sqliteTable('note', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind').notNull(),
  title: text('title').notNull(),
});

export const testSchema = { note };

/** {@link note} 를 만드는 마이그레이션(drizzle-kit 이 만드는 모양). */
export const TEST_MIGRATIONS: readonly Migration[] = [
  {
    tag: '0000_note',
    sql: 'CREATE TABLE `note` (\n\t`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,\n\t`kind` text NOT NULL,\n\t`title` text NOT NULL\n);\n',
  },
];

export const TEST_SPEC = { schema: testSchema, migrations: TEST_MIGRATIONS };
