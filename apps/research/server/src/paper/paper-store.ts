import { and, desc, eq, notInArray } from 'drizzle-orm';

import type { PassKind, PassState, ReviewResult, TraceResult } from '../api/paper.ts';
import type { ResearchDb } from '../db/open.ts';
import {
  paperAccept,
  type PaperAcceptRow,
  paperCheck,
  type PaperCheckRow,
  paperPass,
  type PaperPassRow,
  paperVersion,
  type PaperVersionRow,
} from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';

/** 원고의 기록: 훑은 것, 문장마다 확인한 것, 사람이 넘긴 것, 확정한 투고본. */
export class PaperStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;

  constructor(db: ResearchDb, events: RecordEvents) {
    this.#db = db;
    this.#events = events;
  }

  // ── 훑기

  addPass(projectId: number, kind: PassKind, at: { readonly sha: string; readonly digest: string }, now: Date): PaperPassRow {
    const row = this.#db
      .insert(paperPass)
      .values({ projectId, kind, state: 'RUNNING', sha: at.sha, digest: at.digest, createdAt: now })
      .returning()
      .get();
    this.#events.publish(projectId, 'h-paper', row.id);
    return row;
  }

  pass(id: number): PaperPassRow | null {
    return this.#db.select().from(paperPass).where(eq(paperPass.id, id)).get() ?? null;
  }

  /** 최근 것부터. */
  passes(projectId: number, kind: PassKind, limit = 20): PaperPassRow[] {
    return this.#db
      .select()
      .from(paperPass)
      .where(and(eq(paperPass.projectId, projectId), eq(paperPass.kind, kind)))
      .orderBy(desc(paperPass.id))
      .limit(limit)
      .all();
  }

  running(projectId: number): PaperPassRow[] {
    return this.#db
      .select()
      .from(paperPass)
      .where(and(eq(paperPass.projectId, projectId), eq(paperPass.state, 'RUNNING')))
      .all();
  }

  finish(
    row: PaperPassRow,
    patch: { readonly state: PassState; readonly trace?: TraceResult; readonly review?: ReviewResult },
    now: Date,
  ): void {
    this.#db
      .update(paperPass)
      .set({ ...patch, sha: row.sha, digest: row.digest, endedAt: now })
      .where(eq(paperPass.id, row.id))
      .run();
    this.#events.publish(row.projectId, 'h-paper', row.id);
  }

  // ── 문장

  checks(projectId: number): PaperCheckRow[] {
    return this.#db.select().from(paperCheck).where(eq(paperCheck.projectId, projectId)).all();
  }

  saveChecks(projectId: number, rows: readonly Omit<PaperCheckRow, 'id' | 'projectId'>[]): void {
    this.#db.transaction((tx) => {
      for (const row of rows) {
        tx.insert(paperCheck)
          .values({ projectId, ...row })
          .onConflictDoUpdate({ target: [paperCheck.projectId, paperCheck.digest], set: row })
          .run();
      }
    });
    this.#events.publish(projectId, 'h-paper', null);
  }

  /** 원고에서 없어진 문장의 확인을 치운다. */
  prune(projectId: number, digests: readonly string[]): void {
    const gone = digests.length === 0 ? undefined : notInArray(paperCheck.digest, [...digests]);
    this.#db
      .delete(paperCheck)
      .where(and(eq(paperCheck.projectId, projectId), gone))
      .run();
  }

  // ── 사람이 넘긴 것

  accepts(projectId: number): PaperAcceptRow[] {
    return this.#db.select().from(paperAccept).where(eq(paperAccept.projectId, projectId)).all();
  }

  /** `reason` 이 null 이면 되돌린다. */
  accept(projectId: number, key: string, reason: string | null, basis: string, now: Date): void {
    if (reason === null) {
      this.#db
        .delete(paperAccept)
        .where(and(eq(paperAccept.projectId, projectId), eq(paperAccept.key, key)))
        .run();
    } else {
      const set = { reason, basis, createdAt: now };
      this.#db
        .insert(paperAccept)
        .values({ projectId, key, ...set })
        .onConflictDoUpdate({ target: [paperAccept.projectId, paperAccept.key], set })
        .run();
    }
    this.#events.publish(projectId, 'h-paper', null);
  }

  // ── 투고본

  versions(projectId: number): PaperVersionRow[] {
    return this.#db.select().from(paperVersion).where(eq(paperVersion.projectId, projectId)).orderBy(desc(paperVersion.no)).all();
  }

  addVersion(
    projectId: number,
    input: { readonly label: string; readonly sha: string; readonly digest: string; readonly files: string[] },
    now: Date,
  ): PaperVersionRow {
    const no = (this.versions(projectId)[0]?.no ?? 0) + 1;
    const row = this.#db
      .insert(paperVersion)
      .values({ projectId, no, ...input, createdAt: now })
      .returning()
      .get();
    this.#events.publish(projectId, 'h-paper', row.id);
    return row;
  }
}
