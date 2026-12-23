import { sql } from 'drizzle-orm';
import { integer } from 'drizzle-orm/sqlite-core';

/** 테이블이 함께 쓰는 컬럼 꼴. */

/**
 * 지금 시각(밀리초). 넣을 때 값을 주지 않으면 DB 가 채운다.
 * `unixepoch('subsec')` 를 쓰지 않는 이유: macOS 에서는 Bun 이 OS 의 SQLite 를 쓰는데(실측), 그 함수는 3.42 부터 있다
 * (macOS 13 은 3.39). `julianday` 는 어느 버전에나 있다.
 */
export const NOW_MS = sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`;

export const id = () => integer('id').primaryKey({ autoIncrement: true });

export const time = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const bool = (name: string) => integer(name, { mode: 'boolean' });

export const createdAt = () => time('created_at').notNull().default(NOW_MS);

/** 고친 시각. Drizzle 로 고치면 자동으로 지금 시각이 들어간다. */
export const updatedAt = () =>
  time('updated_at')
    .notNull()
    .default(NOW_MS)
    .$onUpdate(() => new Date());
