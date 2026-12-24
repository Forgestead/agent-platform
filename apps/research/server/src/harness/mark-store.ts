import { desc, eq } from 'drizzle-orm';

import type { ResearchDb } from '../db/open.ts';
import { harnessMark, type HarnessMarkRow } from '../db/schema.ts';
import type { ClaimMark } from './loop-progress.ts';

/** 주장별 기록이 바뀐 때마다의 모습. 같은 모습이면 남기지 않는다. */
export class MarkStore {
  readonly #db: ResearchDb;

  constructor(db: ResearchDb) {
    this.#db = db;
  }

  record(projectId: number, marks: Record<string, ClaimMark>, at: Date): void {
    const last = this.#db
      .select()
      .from(harnessMark)
      .where(eq(harnessMark.projectId, projectId))
      .orderBy(desc(harnessMark.id))
      .limit(1)
      .get();
    if (last === undefined || !Bun.deepEquals(last.marks, marks)) {
      this.#db.insert(harnessMark).values({ projectId, marks, createdAt: at }).run();
    }
  }

  /** 오래된 것부터. */
  list(projectId: number): HarnessMarkRow[] {
    return this.#db.select().from(harnessMark).where(eq(harnessMark.projectId, projectId)).orderBy(harnessMark.id).all();
  }
}
