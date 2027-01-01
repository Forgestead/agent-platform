import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { type DrizzleSQLiteSnapshotJSON, generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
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
    expect(tables).toEqual([
      'asset',
      'content_check',
      'episode',
      'job',
      'job_event',
      'job_queue_pause',
      'maintain_turn',
      'project',
      'question',
      'setting',
      'stage_output',
      'topic',
      'tts_usage',
      'video_group',
      'video_review',
      'youtube_account',
      'youtube_playlist',
    ]);
    expect(columns(db, 'job_event')).toContain('tool_use_id');
    expect(columns(db, 'stage_output')).toEqual([
      'id',
      'project_id',
      'stage',
      'version',
      'data',
      'status',
      'feedback',
      'job_id',
      'created_at',
    ]);
    db.close();
  });

  test('0.3.0: 프로젝트의 분류와 목표 길이, 자료의 코멘트 칸(모두 비울 수 있다)', () => {
    const db = openVideoMemoryDatabase();
    expect(columns(db, 'project')).toEqual([
      'id',
      'name',
      'folder',
      'stage',
      'created_at',
      'category',
      'target_sec',
      'speech_rate',
      'approve_topics',
      'approve_scripts',
      'auto_upload',
      'course',
      'tags',
      'production',
      'closed',
      'check_content',
      'voice',
      'check_video',
      'look',
      'music',
      'approve_publish',
      'make_shorts',
      'name_ideas',
    ]);
    expect(columns(db, 'asset')).toContain('comment');
    const p = db.db.insert(schema.project).values({ name: '옛 프로젝트', folder: 'projects/1' }).returning().get();
    // 0.8.0 의 말하기 속도도 비울 수 있다(비우면 초당 7자)
    expect(p).toMatchObject({ category: null, targetSec: null, speechRate: null });
    const a = db.db
      .insert(schema.asset)
      .values({ projectId: p.id, kind: 'BRIEF', file: 'a.md', mime: 'text/markdown', status: 'DONE' })
      .returning()
      .get();
    expect(a.comment).toBeNull();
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
    const row = {
      projectId: p.id,
      stage: 'PLAN' as const,
      version: 1,
      data: { sections: [], totalSec: 0, readingTotalSec: 0 },
      status: 'DRAFT' as const,
    };
    db.insert(schema.stageOutput).values(row).run();
    expect(() => db.insert(schema.stageOutput).values(row).run()).toThrow();
    close();
  });

  test('홈에 video-agent.db 를 만든다', () => {
    const home = mkdtempSync(join(tmpdir(), 'video-db-'));
    try {
      const db = openVideoDatabase(home);
      expect(db.file).toBe(join(home, 'video-agent.db'));
      expect(db.migrated.applied).toEqual(MIGRATIONS.map((m) => m.tag));
      expect(MIGRATIONS[0]!.tag).toBe('0000_init');
      db.close();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  /**
   * `schema.ts` 를 고치고 `bun run db:generate` 를 잊으면 여기서 걸린다: drizzle-kit 이 마지막 스냅샷과 지금 스키마를
   * 비교해 만들 SQL 이 없어야 한다.
   */
  test('schema.ts 와 마이그레이션이 어긋나지 않는다(바꿨으면 bun run db:generate)', async () => {
    const dir = resolve(import.meta.dir, '../src/db/migrations');
    const journal = JSON.parse(readFileSync(join(dir, 'meta/_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    const last = journal.entries.reduce((a, b) => (b.idx > a.idx ? b : a));
    expect(journal.entries.map((e) => e.tag)).toEqual(MIGRATIONS.map((m) => m.tag));
    const snapshotFile = join(dir, 'meta', `${String(last.idx).padStart(4, '0')}_snapshot.json`);
    const previous = JSON.parse(readFileSync(snapshotFile, 'utf8')) as DrizzleSQLiteSnapshotJSON;
    const current = await generateSQLiteDrizzleJson(schema, previous.id);
    expect(await generateSQLiteMigration(previous, current)).toEqual([]);
  });

  /**
   * 마이그레이션 SQL 자체도 본다: 낸 마이그레이션을 차례로 적용한 DB 와, 빈 스키마에서 지금 `schema.ts` 로 한 번에 만든
   * DB 가 같은 모양(칸 이름, 타입, NOT NULL, 기본값, 기본 키, 인덱스와 그 칸, 외래 키)이어야 한다.
   * 이미 낸 SQL 을 손으로 고치거나 줄을 지우면 여기서 걸린다(스냅샷 비교만으로는 못 잡는다).
   */
  test('마이그레이션을 적용한 DB 와 schema.ts 로 처음부터 만든 DB 의 모양이 같다', async () => {
    const empty = await generateSQLiteDrizzleJson({});
    const current = await generateSQLiteDrizzleJson(schema, empty.id);
    const fresh = new Database(':memory:');
    for (const statement of await generateSQLiteMigration(empty, current)) {
      fresh.run(statement);
    }
    const migrated = openVideoMemoryDatabase();
    try {
      const expected = shapeOf(fresh);
      expect(Object.keys(expected)).toEqual([
        'asset',
        'content_check',
        'episode',
        'job',
        'job_event',
        'job_queue_pause',
        'maintain_turn',
        'project',
        'question',
        'setting',
        'stage_output',
        'topic',
        'tts_usage',
        'video_group',
        'video_review',
        'youtube_account',
        'youtube_playlist',
      ]);
      expect(shapeOf(migrated.sqlite)).toEqual(expected);
    } finally {
      migrated.close();
      fresh.close();
    }
  });
});

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** 표마다 칸(이름순), 인덱스(이름순, 칸 포함), 외래 키. 마이그레이션 기록 표(core)와 SQLite 내부 표는 뺀다. */
function shapeOf(sqlite: Database): Record<string, unknown> {
  const tables = sqlite
    .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all()
    .map((r) => r.name)
    .filter((name) => !name.startsWith('sqlite_') && name !== 'schema_migration');
  return Object.fromEntries(
    tables.map((table) => {
      const columns = sqlite
        .query<{ name: string; type: string; notnull: number; dflt_value: string | null; pk: number }, []>(`PRAGMA table_info(${table})`)
        .all()
        .map(({ name, type, notnull, dflt_value, pk }) => ({ name, type, notnull, dflt_value, pk }))
        .sort(byName);
      const indexes = sqlite
        .query<{ name: string; unique: number; origin: string; partial: number }, []>(`PRAGMA index_list(${table})`)
        .all()
        .map(({ name, unique, origin, partial }) => ({
          name,
          unique,
          origin,
          partial,
          columns: sqlite
            .query<{ name: string }, []>(`PRAGMA index_info(${name})`)
            .all()
            .map((c) => c.name),
        }))
        .sort(byName);
      const foreignKeys = sqlite
        .query<{ table: string; from: string; to: string; on_update: string; on_delete: string }, []>(`PRAGMA foreign_key_list(${table})`)
        .all()
        .map(({ table: to_table, from, to, on_update, on_delete }) => ({ to_table, from, to, on_update, on_delete }))
        .sort((a, b) => a.from.localeCompare(b.from));
      return [table, { columns, indexes, foreignKeys }];
    }),
  );
}
