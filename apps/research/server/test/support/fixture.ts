import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openResearchMemoryDatabase, type ResearchDatabase } from '../../src/db/database.ts';
import { RecordEvents, type RecordChange } from '../../src/events/record-events.ts';
import { ProjectService } from '../../src/project/project-service.ts';

/** 시험마다 임시 폴더와 메모리 DB. `cleanup()` 을 afterEach 에서 부른다. */
export interface Fixture {
  readonly database: ResearchDatabase;
  readonly events: RecordEvents;
  readonly changes: RecordChange[];
  readonly projects: ProjectService;
  tempDir(prefix?: string): string;
  /** 임시 연구 폴더를 만들어 등록한다. */
  project(name?: string): { readonly id: number; readonly root: string };
  cleanup(): void;
}

export function fixture(): Fixture {
  const database = openResearchMemoryDatabase();
  const events = new RecordEvents();
  const changes: RecordChange[] = [];
  events.subscribe((c) => changes.push(c));
  const projects = new ProjectService(database.db, events);
  const dirs: string[] = [];
  const tempDir = (prefix = 'ra-test-') => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  };
  return {
    database,
    events,
    changes,
    projects,
    tempDir,
    project(name = '시험 연구') {
      const dir = join(tempDir(), 'study');
      mkdirSync(dir);
      const row = projects.register(dir, name);
      return { id: row.id, root: row.root };
    },
    cleanup() {
      database.close();
      for (const d of dirs.splice(0)) {
        rmSync(d, { recursive: true, force: true });
      }
    },
  };
}
