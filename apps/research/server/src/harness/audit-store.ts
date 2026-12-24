import { desc, eq } from 'drizzle-orm';

import type { AuditConcern, AuditFacts, AuditState } from '../api/harness.ts';
import type { ResearchDb } from '../db/open.ts';
import { harnessAudit, type HarnessAuditRow, harnessVisit, type HarnessVisitRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';

/** 진행 점검의 기록과, 사람이 현황을 마지막으로 본 때. */
export class AuditStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;

  constructor(db: ResearchDb, events: RecordEvents) {
    this.#db = db;
    this.#events = events;
  }

  /** 최근 것부터. */
  list(projectId: number, limit = 20): HarnessAuditRow[] {
    return this.#db
      .select()
      .from(harnessAudit)
      .where(eq(harnessAudit.projectId, projectId))
      .orderBy(desc(harnessAudit.id))
      .limit(limit)
      .all();
  }

  /** 끝나지 않은 점검(모든 연구). */
  running(): HarnessAuditRow[] {
    return this.#db.select().from(harnessAudit).where(eq(harnessAudit.state, 'RUNNING')).all();
  }

  add(projectId: number, facts: AuditFacts, at: Date): HarnessAuditRow {
    const row = this.#db.insert(harnessAudit).values({ projectId, facts, concerns: [], createdAt: at }).returning().get();
    this.#events.publish(projectId, 'h-audit', row.id);
    return row;
  }

  finish(id: number, patch: { readonly state: AuditState; readonly summary?: string; readonly concerns?: AuditConcern[] }, at: Date): void {
    const row = this.#db
      .update(harnessAudit)
      .set({ ...patch, endedAt: at })
      .where(eq(harnessAudit.id, id))
      .returning()
      .get();
    if (row !== undefined) {
      this.#events.publish(row.projectId, 'h-audit', id);
    }
  }

  visit(projectId: number): HarnessVisitRow | null {
    return this.#db.select().from(harnessVisit).where(eq(harnessVisit.projectId, projectId)).get() ?? null;
  }

  saveVisit(row: HarnessVisitRow): void {
    const { projectId, ...values } = row;
    this.#db
      .insert(harnessVisit)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: harnessVisit.projectId, set: values })
      .run();
  }
}
