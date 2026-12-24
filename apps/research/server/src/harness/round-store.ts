import { and, desc, eq, gte, inArray } from 'drizzle-orm';

import type { ResearchDb } from '../db/open.ts';
import { harnessRound, type HarnessRoundRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';

/** 자동 진행의 바퀴 기록. */
export class RoundStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;

  constructor(db: ResearchDb, events: RecordEvents) {
    this.#db = db;
    this.#events = events;
  }

  /** 최근 것부터. */
  list(projectId: number, limit = 100): HarnessRoundRow[] {
    return this.#db
      .select()
      .from(harnessRound)
      .where(eq(harnessRound.projectId, projectId))
      .orderBy(desc(harnessRound.id))
      .limit(limit)
      .all();
  }

  open(projectId: number): HarnessRoundRow[] {
    return this.#db
      .select()
      .from(harnessRound)
      .where(and(eq(harnessRound.projectId, projectId), inArray(harnessRound.state, ['CHOOSING', 'WORKING'])))
      .orderBy(harnessRound.id)
      .all();
  }

  /** `since` 뒤에 스스로 시작해 일을 맡긴 바퀴 수. 할 일이 없어 쉰 것은 세지 않는다. */
  usedSince(projectId: number, since: Date): number {
    return this.#db
      .select()
      .from(harnessRound)
      .where(and(eq(harnessRound.projectId, projectId), eq(harnessRound.trigger, 'auto'), gte(harnessRound.startedAt, since)))
      .all()
      .filter((r) => r.outcome !== 'idle').length;
  }

  add(input: Omit<typeof harnessRound.$inferInsert, 'id' | 'no'>): HarnessRoundRow {
    const no = (this.list(input.projectId, 1)[0]?.no ?? 0) + 1;
    const row = this.#db
      .insert(harnessRound)
      .values({ ...input, no })
      .returning()
      .get();
    this.#events.publish(row.projectId, 'h-round', row.id);
    return row;
  }

  update(row: Pick<HarnessRoundRow, 'id' | 'projectId'>, patch: Partial<Omit<HarnessRoundRow, 'id' | 'projectId' | 'no'>>): void {
    this.#db.update(harnessRound).set(patch).where(eq(harnessRound.id, row.id)).run();
    this.#events.publish(row.projectId, 'h-round', row.id);
  }

  remove(row: Pick<HarnessRoundRow, 'id' | 'projectId'>): void {
    this.#db.delete(harnessRound).where(eq(harnessRound.id, row.id)).run();
    this.#events.publish(row.projectId, 'h-round', row.id);
  }
}
