import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
import { eq } from 'drizzle-orm';

import { MIGRATIONS } from '../src/db/migrations/index.ts';
import { openVideoDatabase, openVideoMemoryDatabase } from '../src/db/open.ts';
import * as schema from '../src/db/schema.ts';

function columns(db: ReturnType<typeof openVideoMemoryDatabase>, table: string): string[] {
  return db.sqlite
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .map((r) => r.name);
}

describe('DB', () => {
  test('모든 테이블과 core 작업 줄의 도구 id 칸이 있다', () => {
    const db = openVideoMemoryDatabase();
    const tables = db.sqlite
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name)
      // SQLite 내부 표와 마이그레이션 기록 표(core)는 뺀다
      .filter((name) => !name.startsWith('sqlite_') && name !== 'schema_migration')
      .sort();
    expect(tables).toEqual(['asset', 'job', 'job_event', 'project', 'question', 'setting', 'stage_output']);
    expect(columns(db, 'job_event')).toContain('tool_use_id');
    expect(columns(db, 'stage_output')).toEqual(['id', 'project_id', 'stage', 'version', 'data', 'status', 'feedback', 'job_id', 'created_at']);
    db.close();
  });

  test('프로젝트를 지우면 자료·판·질문도 지워진다', () => {
    const { db, close } = openVideoMemoryDatabase();
    const p = db.insert(schema.project).values({ name: '시험', folder: 'projects/1' }).returning().get();
    db.insert(schema.asset).values({ projectId: p.id, kind: 'BRIEF', file: 'a.md', mime: 'text/markdown', status: 'DONE' }).run();
    db.insert(schema.stageOutput)
      .values({ projectId: p.id, stage: 'PLAN', version: 1, data: { sections: [], totalSec: 0, readingTotalSec: 0 }, status: 'DRAFT' })
      .run();
    db.insert(schema.question).values({ projectId: p.id, stage: 'PLAN', text: '누구?', why: '대상', status: 'OPEN' }).run();
    db.delete(schema.project).where(eq(schema.project.id, p.id)).run();
    expect(db.select().from(schema.asset).all()).toEqual([]);
    expect(db.select().from(schema.stageOutput).all()).toEqual([]);
    expect(db.select().from(schema.question).all()).toEqual([]);
    close();
  });

  test('같은 단계의 같은 판 번호는 하나뿐이다', () => {
    const { db, close } = openVideoMemoryDatabase();
    const p = db.insert(schema.project).values({ name: '시험', folder: 'projects/1' }).returning().get();
    const row = { projectId: p.id, stage: 'PLAN' as const, version: 1, data: { sections: [], totalSec: 0, readingTotalSec: 0 }, status: 'DRAFT' as const };
    db.insert(schema.stageOutput).values(row).run();
    expect(() => db.insert(schema.stageOutput).values(row).run()).toThrow();
    close();
  });

  test('홈에 video-agent.db 를 만든다', () => {
    const home = mkdtempSync(join(tmpdir(), 'video-db-'));
    try {
      const db = openVideoDatabase(home);
      expect(db.file).toBe(join(home, 'video-agent.db'));
      expect(db.migrated.applied).toEqual(['0000_init']);
      db.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test('schema.ts 와 마이그레이션이 어긋나지 않는다(바꿨으면 bun run db:generate)', async () => {
    const empty = await generateSQLiteDrizzleJson({});
    const current = await generateSQLiteDrizzleJson(schema, empty.id);
    const expected = (await generateSQLiteMigration(empty, current)).join('\n');
    const applied = MIGRATIONS.map((m) => m.sql.replaceAll('--> statement-breakpoint', '\n'))
      .join('\n')
      .replace(/\s+/g, ' ')
      .trim();
    // 마이그레이션이 하나인 동안은 처음부터 만든 SQL 과 같아야 한다. 둘째부터는 스냅샷 비교로 바꾼다.
    expect(MIGRATIONS).toHaveLength(1);
    expect(applied).toBe(expected.replace(/\s+/g, ' ').trim());
  });
});
