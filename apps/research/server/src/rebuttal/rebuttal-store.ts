import { eq } from 'drizzle-orm';

import type { ResearchDb } from '../db/open.ts';
import { reviewComment, type ReviewCommentRow, submission, type SubmissionRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';

export type NewComment = Pick<ReviewCommentRow, 'reviewer' | 'quote' | 'ask' | 'major' | 'need'>;
type LetterPatch = Partial<Pick<SubmissionRow, 'letter' | 'reading' | 'leftover' | 'answering'>>;

/** 심사평과 의견의 기록. */
export class RebuttalStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;

  constructor(db: ResearchDb, events: RecordEvents) {
    this.#db = db;
    this.#events = events;
  }

  submission(id: number): SubmissionRow | null {
    return this.#db.select().from(submission).where(eq(submission.id, id)).get() ?? null;
  }

  submissions(projectId: number): SubmissionRow[] {
    return this.#db.select().from(submission).where(eq(submission.projectId, projectId)).orderBy(submission.id).all();
  }

  saveLetter(row: SubmissionRow, patch: LetterPatch): void {
    this.#db.update(submission).set(patch).where(eq(submission.id, row.id)).run();
    this.#events.publish(row.projectId, 'h-submission', row.venueId);
  }

  comments(submissionId: number): ReviewCommentRow[] {
    return this.#db.select().from(reviewComment).where(eq(reviewComment.submissionId, submissionId)).orderBy(reviewComment.no).all();
  }

  byProject(projectId: number): ReviewCommentRow[] {
    return this.#db.select().from(reviewComment).where(eq(reviewComment.projectId, projectId)).orderBy(reviewComment.id).all();
  }

  /** 의견을 통째로 바꾼다. 같은 문장의 의견은 맡긴 작업과 답변을 이어받는다. */
  replace(row: SubmissionRow, list: readonly NewComment[]): void {
    const had = new Map(this.comments(row.id).map((c) => [c.quote, c]));
    this.#db.transaction((tx) => {
      tx.delete(reviewComment).where(eq(reviewComment.submissionId, row.id)).run();
      list.forEach((c, i) => {
        const old = had.get(c.quote);
        had.delete(c.quote);
        tx.insert(reviewComment)
          .values({
            taskIds: [],
            changes: [],
            unknown: [],
            ...old,
            ...c,
            projectId: row.projectId,
            submissionId: row.id,
            no: i + 1,
          })
          .run();
      });
    });
    this.#events.publish(row.projectId, 'h-submission', row.venueId);
  }

  update(
    row: ReviewCommentRow,
    patch: Partial<Pick<ReviewCommentRow, 'taskIds' | 'answer' | 'changes' | 'left' | 'unknown' | 'answeredAt' | 'confirmedAt'>>,
  ) {
    this.#db.update(reviewComment).set(patch).where(eq(reviewComment.id, row.id)).run();
    this.#events.publish(row.projectId, 'h-submission', null);
  }
}
