import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterAll, describe, expect, spyOn, test } from 'bun:test';
import { eq, inArray } from 'drizzle-orm';

import { DB_BACKUP_FILE, DB_FILE, open, openDatabase, openMemoryDatabase, STATEMENT_CACHE_SIZE } from '../src/db/database.ts';
import { migrate, type Migration } from '../src/db/migrate.ts';
import { log } from '../src/log.ts';
import { note, TEST_MIGRATIONS, TEST_SPEC } from './support/test-schema.ts';

/**
 * dev `test/db.test.ts` 의 「DB 파일」·「닫기」·「마이그레이션」 묶음을 옮긴 것. 스키마는 시험용 테이블 하나다
 * (dev 의 스키마 확인·마이그레이션 목록 시험은 dev 에 남는다).
 */
const root = mkdtempSync(join(tmpdir(), 'agent-core-db-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function home(name: string): string {
  return mkdtempSync(join(root, `${name}-`));
}

/** 마이그레이션만 주는 열기(dev 의 `open(file, migrations, backupFile)` 모양). */
const spec = (migrations: readonly Migration[]) => ({ schema: {}, migrations });

describe('DB 파일', () => {
  test('첫 기동에 파일을 만들고, 다시 열면 그대로 쓴다', () => {
    const h = home('first');
    const first = openDatabase(h, TEST_SPEC);
    expect(existsSync(join(h, DB_FILE))).toBe(true);
    expect(first.migrated.applied.length).toBe(TEST_MIGRATIONS.length);
    expect(first.migrated.backup).toBeNull();
    expect(first.sqlite.query<{ journal_mode: string }, []>('PRAGMA journal_mode').get()?.journal_mode).toBe('wal');
    first.db.insert(note).values({ kind: 'system', title: '남는다' }).run();
    first.close();

    const again = openDatabase(h, TEST_SPEC);
    expect(again.migrated.applied).toEqual([]);
    expect(again.db.select().from(note).get()?.title).toBe('남는다');
    // 새로 적용할 것이 없으면 사본을 뜨지 않는다
    expect(existsSync(join(h, DB_BACKUP_FILE))).toBe(false);
    again.close();
  });

  test('파일 이름과 사본 이름을 줄 수 있다(기본은 dev 의 이름)', () => {
    expect(DB_FILE).toBe('dev-agent.db');
    expect(DB_BACKUP_FILE).toBe('dev-agent.db.before-upgrade');
    const h = home('named');
    const files = { file: 'research-agent.db', backupFile: 'research-agent.db.before-upgrade' };
    const d = openDatabase(h, { ...TEST_SPEC, ...files });
    expect(d.file).toBe(join(h, 'research-agent.db'));
    expect(existsSync(join(h, DB_FILE))).toBe(false);
    d.close();
    // 쓰던 DB 를 올릴 때 준 이름으로 사본을 뜬다
    const v2: Migration = { tag: '0001_more', sql: 'ALTER TABLE note ADD COLUMN extra TEXT;' };
    const up = openDatabase(h, { ...TEST_SPEC, ...files, migrations: [...TEST_MIGRATIONS, v2] });
    expect(up.migrated.backup).toBe(join(h, 'research-agent.db.before-upgrade'));
    up.close();
  });
});

describe('닫기', () => {
  /** Windows 에서는 문장이 남은 채 닫으면 DB 파일이 잠겨 있다 — 어느 OS 에서나 같은 조건을 확인한다. */
  test('Drizzle 로 질의한 뒤에도 남는 문장 없이 닫힌다', () => {
    const h = home('close');
    const d = openDatabase(h, TEST_SPEC);
    d.db.insert(note).values({ kind: 'system', title: 'a' }).run();
    d.db.select().from(note).all();
    d.db.update(note).set({ title: 'b' }).where(eq(note.id, 1)).run();
    d.db.transaction((tx) => {
      tx.insert(note).values({ kind: 'system', title: 'c' }).run();
    });
    expect(
      d.db
        .select()
        .from(note)
        .all()
        .map((n) => n.title),
    ).toEqual(['b', 'c']);
    // 닫기는 엄격하게 닫아 보고(close(true)), 정리되지 않은 문장이 있으면 경고를 찍는다
    const warn = spyOn(log, 'warn');
    try {
      d.close();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
    rmSync(h, { recursive: true, force: true });
    expect(existsSync(h)).toBe(false);
  });

  /** Bun 의 `query()` 캐시는 20개뿐이라 그 뒤 문장은 정리되지 않았다(실측) — 질의 모양이 많아도 남는 문장이 없어야 한다. */
  test('질의 모양이 많아도(캐시 상한을 넘겨도) 남는 문장 없이 닫힌다', () => {
    const h = home('close-many');
    const d = openDatabase(h, TEST_SPEC);
    d.db.insert(note).values({ kind: 'system', title: 'a' }).run();
    // inArray 는 값 개수마다 SQL 이 다르다 → 서로 다른 질의 STATEMENT_CACHE_SIZE + 10 개
    for (let n = 1; n <= STATEMENT_CACHE_SIZE + 10; n++) {
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      expect(d.db.select().from(note).where(inArray(note.id, ids)).all()).toHaveLength(1);
    }
    // 밀려나 정리된 모양을 다시 써도 된다
    expect(
      d.db
        .select()
        .from(note)
        .where(inArray(note.id, [1]))
        .all(),
    ).toHaveLength(1);
    const warn = spyOn(log, 'warn');
    try {
      d.close();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
    rmSync(h, { recursive: true, force: true });
    expect(existsSync(h)).toBe(false);
  });

  test('같은 SQL 을 여러 번 돌려도 값이 섞이지 않는다', () => {
    const d = openMemoryDatabase(TEST_SPEC);
    for (const title of ['x', 'y', 'z']) {
      d.db.insert(note).values({ kind: 'k', title }).run();
    }
    const byId = (n: number) => d.db.select().from(note).where(eq(note.id, n)).get()?.title;
    expect([byId(1), byId(3), byId(2), byId(9)]).toEqual(['x', 'z', 'y', undefined]);
    d.close();
  });
});

describe('마이그레이션', () => {
  const V1: Migration = { tag: '0000_a', sql: 'CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT);' };
  const V2: Migration = {
    tag: '0001_b',
    sql: 'ALTER TABLE t ADD COLUMN n INTEGER DEFAULT 0 NOT NULL;\n--> statement-breakpoint\nCREATE INDEX idx_t_n ON t (n);',
  };

  test('적용하지 않은 것만 순서대로 적용한다', () => {
    const sqlite = new Database(':memory:');
    expect(migrate(sqlite, [V1]).applied).toEqual(['0000_a']);
    expect(migrate(sqlite, [V1]).applied).toEqual([]);
    expect(migrate(sqlite, [V1, V2]).applied).toEqual(['0001_b']);
    sqlite.run("INSERT INTO t (v) VALUES ('x')");
    expect(sqlite.query<{ n: number }, []>('SELECT n FROM t').get()?.n).toBe(0);
    sqlite.close();
  });

  test('실패한 마이그레이션은 흔적을 남기지 않는다', () => {
    const sqlite = new Database(':memory:');
    migrate(sqlite, [V1]);
    const broken: Migration = {
      tag: '0001_broken',
      sql: 'ALTER TABLE t ADD COLUMN ok INTEGER;\n--> statement-breakpoint\nALTER TABLE missing ADD COLUMN x INTEGER;',
    };
    expect(() => migrate(sqlite, [V1, broken])).toThrow('0001_broken');
    const columns = sqlite
      .query<{ name: string }, []>('PRAGMA table_info(t)')
      .all()
      .map((c) => c.name);
    expect(columns).toEqual(['id', 'v']);
    expect(sqlite.query('SELECT tag FROM schema_migration').all()).toEqual([{ tag: '0000_a' }]);
    sqlite.close();
  });

  test('여럿을 올리다 하나가 실패하면 앞의 것도 적용되지 않는다', () => {
    const sqlite = new Database(':memory:');
    migrate(sqlite, [V1]);
    const broken: Migration = { tag: '0002_broken', sql: 'ALTER TABLE missing ADD COLUMN x INTEGER;' };
    expect(() => migrate(sqlite, [V1, V2, broken])).toThrow('0002_broken');
    expect(sqlite.query('SELECT tag FROM schema_migration').all()).toEqual([{ tag: '0000_a' }]);
    expect(
      sqlite
        .query<{ name: string }, []>('PRAGMA table_info(t)')
        .all()
        .map((c) => c.name),
    ).toEqual(['id', 'v']);
    sqlite.close();
  });

  test('올리다 실패한 뒤 다시 띄워도 사본은 올리기 전 모습이다', () => {
    const h = home('retry');
    const file = join(h, DB_FILE);
    const backup = join(h, DB_BACKUP_FILE);
    open(file, spec([V1]), backup).close();
    const broken: Migration = { tag: '0002_broken', sql: 'ALTER TABLE missing ADD COLUMN x INTEGER;' };

    for (let attempt = 0; attempt < 2; attempt++) {
      // 감시자가 다시 띄우는 경우처럼 두 번 실패한다
      expect(() => open(file, spec([V1, V2, broken]), backup)).toThrow(backup);
      const kept = new Database(backup, { readonly: true });
      expect(kept.query('SELECT tag FROM schema_migration').all()).toEqual([{ tag: '0000_a' }]);
      kept.close();
    }
    // 원본도 그대로라 옛 버전으로 다시 열 수 있다
    const old = open(file, spec([V1]), backup);
    expect(old.migrated.applied).toEqual([]);
    old.close();
  });

  test('테이블을 다시 만드는 마이그레이션이 자식 행을 지우지 않는다', () => {
    const sqlite = new Database(':memory:');
    sqlite.run('PRAGMA foreign_keys = ON');
    const base: Migration = {
      tag: '0000_fk',
      sql: [
        'CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT);',
        'CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL REFERENCES parent(id) ON DELETE CASCADE);',
      ].join('\n--> statement-breakpoint\n'),
    };
    migrate(sqlite, [base]);
    sqlite.run("INSERT INTO parent (id, name) VALUES (1, 'p')");
    sqlite.run('INSERT INTO child (id, parent_id) VALUES (10, 1)');

    // drizzle-kit 이 컬럼 형식을 바꿀 때 만드는 모양: 새 테이블로 옮기고 옛 테이블을 지운다
    const rebuild: Migration = {
      tag: '0001_rebuild',
      sql: [
        'PRAGMA foreign_keys=OFF;',
        'CREATE TABLE __new_parent (id INTEGER PRIMARY KEY, name TEXT NOT NULL);',
        'INSERT INTO __new_parent (id, name) SELECT id, name FROM parent;',
        'DROP TABLE parent;',
        'ALTER TABLE __new_parent RENAME TO parent;',
        'PRAGMA foreign_keys=ON;',
      ].join('\n--> statement-breakpoint\n'),
    };
    migrate(sqlite, [base, rebuild]);
    expect(sqlite.query('SELECT id, parent_id FROM child').all()).toEqual([{ id: 10, parent_id: 1 }]);
    // 끝나면 외래 키 검사가 다시 켜져 있다
    expect(sqlite.query<{ foreign_keys: number }, []>('PRAGMA foreign_keys').get()?.foreign_keys).toBe(1);
    expect(() => sqlite.run('INSERT INTO child (id, parent_id) VALUES (11, 99)')).toThrow();
    sqlite.close();
  });

  test('외래 키가 어긋나게 되는 마이그레이션은 적용하지 않는다', () => {
    const sqlite = new Database(':memory:');
    sqlite.run('PRAGMA foreign_keys = ON');
    const base: Migration = {
      tag: '0000_fk',
      sql: 'CREATE TABLE parent (id INTEGER PRIMARY KEY);\n--> statement-breakpoint\nCREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id));',
    };
    migrate(sqlite, [base]);
    sqlite.run('INSERT INTO parent (id) VALUES (1)');
    sqlite.run('INSERT INTO child (id, parent_id) VALUES (10, 1)');
    const orphaning: Migration = { tag: '0001_orphan', sql: 'DELETE FROM parent;' };
    expect(() => migrate(sqlite, [base, orphaning])).toThrow('외래 키');
    expect(sqlite.query('SELECT count(*) AS n FROM parent').get()).toEqual({ n: 1 });
    sqlite.close();
  });

  test('더 새 버전이 쓰던 DB 는 손대지 않고 거부한다', () => {
    const sqlite = new Database(':memory:');
    migrate(sqlite, [V1, V2]);
    expect(() => migrate(sqlite, [V1])).toThrow('더 새 버전의 Dev Agent 가');
    // 앱 이름을 주면 그 이름으로 안내한다(열기에서도)
    expect(() => migrate(sqlite, [V1], undefined, 'Research Agent')).toThrow('더 새 버전의 Research Agent 가');
    sqlite.close();
    const h = home('newer');
    open(join(h, 'x.db'), spec([V1, V2])).close();
    expect(() => open(join(h, 'x.db'), { ...spec([V1]), appName: 'Video Agent' })).toThrow('더 새 버전의 Video Agent 가');
  });

  test('쓰던 DB 를 올릴 때는 적용 전의 사본을 떠 둔다', () => {
    const h = home('upgrade');
    const file = join(h, DB_FILE);
    const backup = join(h, DB_BACKUP_FILE);

    const v1 = open(file, spec([V1]), backup);
    expect(v1.migrated.backup).toBeNull();
    v1.sqlite.run("INSERT INTO t (v) VALUES ('옛 값')");
    v1.close();

    const v2 = open(file, spec([V1, V2]), backup);
    expect(v2.migrated.backup).toBe(backup);
    v2.close();

    // 사본은 올리기 전 모습이다: 값은 있고 새 컬럼은 없다
    const old = new Database(backup, { readonly: true });
    expect(old.query<{ v: string }, []>('SELECT v FROM t').get()?.v).toBe('옛 값');
    expect(
      old
        .query<{ name: string }, []>('PRAGMA table_info(t)')
        .all()
        .map((c) => c.name),
    ).toEqual(['id', 'v']);
    old.close();
  });
});
