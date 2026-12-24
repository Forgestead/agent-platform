import { and, desc, eq, sql } from 'drizzle-orm';

import type { FormCheck, VenueLimits } from '../api/submission.ts';
import type { ResearchDb } from '../db/open.ts';
import {
  agentUse,
  type AgentUseRow,
  submission,
  type SubmissionRow,
  venue,
  venueForm,
  type VenueFormRow,
  type VenueRow,
} from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';

export const NO_LIMITS: VenueLimits = { maxPages: null, maxWords: null, abstractWords: null, abstractChars: null, anonymous: null };

/** 투고의 기록: 투고처, 양식 점검, 낸 것, 쓴 모델. */
export class SubmissionStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;

  constructor(db: ResearchDb, events: RecordEvents) {
    this.#db = db;
    this.#events = events;
  }

  #changed(projectId: number, id: number | null): void {
    this.#events.publish(projectId, 'h-submission', id);
  }

  // ── 투고처

  venues(projectId: number): VenueRow[] {
    return this.#db.select().from(venue).where(eq(venue.projectId, projectId)).orderBy(venue.id).all();
  }

  venue(id: number): VenueRow | null {
    return this.#db.select().from(venue).where(eq(venue.id, id)).get() ?? null;
  }

  addVenue(projectId: number, input: { readonly name: string; readonly url: string; readonly notice: string }, now: Date): VenueRow {
    const row = this.#db
      .insert(venue)
      .values({
        projectId,
        ...input,
        reading: 'RUNNING',
        triedAt: now,
        rules: [],
        limits: NO_LIMITS,
        missing: [],
        changes: [],
        lateTold: [],
        createdAt: now,
      })
      .returning()
      .get();
    this.#changed(projectId, row.id);
    return row;
  }

  updateVenue(row: VenueRow, patch: Partial<Omit<VenueRow, 'id' | 'projectId'>>): void {
    this.#db.update(venue).set(patch).where(eq(venue.id, row.id)).run();
    this.#changed(row.projectId, row.id);
  }

  removeVenue(row: VenueRow): void {
    this.#db.delete(venue).where(eq(venue.id, row.id)).run();
    this.#changed(row.projectId, row.id);
  }

  // ── 양식 점검

  /** 최근 것부터. */
  forms(projectId: number): VenueFormRow[] {
    return this.#db.select().from(venueForm).where(eq(venueForm.projectId, projectId)).orderBy(desc(venueForm.id)).all();
  }

  form(id: number): VenueFormRow | null {
    return this.#db.select().from(venueForm).where(eq(venueForm.id, id)).get() ?? null;
  }

  addForm(projectId: number, venueId: number, versionId: number, now: Date): VenueFormRow {
    const row = this.#db
      .insert(venueForm)
      .values({ projectId, venueId, versionId, state: 'RUNNING', checks: [], createdAt: now })
      .returning()
      .get();
    this.#changed(projectId, venueId);
    return row;
  }

  finishForm(row: VenueFormRow, state: 'DONE' | 'FAILED', checks: readonly FormCheck[], now: Date): void {
    this.#db.update(venueForm).set({ state, checks, endedAt: now }).where(eq(venueForm.id, row.id)).run();
    this.#changed(row.projectId, row.venueId);
  }

  // ── 낸 것

  /** 최근 것부터. */
  submissions(projectId: number): SubmissionRow[] {
    return this.#db.select().from(submission).where(eq(submission.projectId, projectId)).orderBy(desc(submission.id)).all();
  }

  addSubmission(projectId: number, input: { readonly venueId: number; readonly versionId: number; readonly on: string }, now: Date): void {
    this.#db
      .insert(submission)
      .values({ projectId, ...input, createdAt: now })
      .run();
    this.#changed(projectId, input.venueId);
  }

  updateSubmission(row: SubmissionRow, patch: Pick<SubmissionRow, 'result' | 'decidedOn' | 'note'>): void {
    this.#db.update(submission).set(patch).where(eq(submission.id, row.id)).run();
    this.#changed(row.projectId, row.venueId);
  }

  removeSubmission(row: SubmissionRow): void {
    this.#db.delete(submission).where(eq(submission.id, row.id)).run();
    this.#changed(row.projectId, row.venueId);
  }

  // ── 쓴 모델

  uses(projectId: number): AgentUseRow[] {
    return this.#db.select().from(agentUse).where(eq(agentUse.projectId, projectId)).orderBy(agentUse.id).all();
  }

  /** 앞서 같은 일에 같은 모델을 쓴 적이 있으면 횟수만 더한다. */
  noteUse(projectId: number, use: string, model: string, now: Date): void {
    this.#db
      .insert(agentUse)
      .values({ projectId, use, model, runs: 1, firstAt: now, lastAt: now })
      .onConflictDoUpdate({
        target: [agentUse.projectId, agentUse.use, agentUse.model],
        set: { runs: sql`${agentUse.runs} + 1`, lastAt: now },
      })
      .run();
  }

  /** 열려 있는 투고: 냈고 아직 답을 받지 못한 것. */
  pending(projectId: number): SubmissionRow[] {
    return this.#db
      .select()
      .from(submission)
      .where(and(eq(submission.projectId, projectId), sql`${submission.result} is null`))
      .all();
  }
}
