import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';

import type { CandidateKind } from '../api/watch.ts';
import type { Db } from '../db/open.ts';
import { issueCandidate } from '../db/schema.ts';

type CandidateState = 'OPEN' | 'PICKED' | 'DISMISSED';

export type Candidate = Omit<typeof issueCandidate.$inferSelect, 'kind' | 'state'> & {
  readonly kind: CandidateKind;
  readonly state: CandidateState;
};

export type NewCandidate = Pick<Candidate, 'projectPath' | 'kind' | 'key' | 'ref' | 'title' | 'body' | 'url'>;

/** 이슈 후보 저장소(`issue_candidate`). `endedAt` 이 없는 행만 살아 있는 문제다. */
export class CandidateStore {
  readonly #db: Db;
  readonly #now: () => number;

  constructor(db: Db, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  insert(c: NewCandidate): Candidate {
    const at = new Date(this.#now());
    return this.#db
      .insert(issueCandidate)
      .values({ ...c, state: 'OPEN', createdAt: at, updatedAt: at })
      .returning()
      .get() as Candidate;
  }

  find(id: number): Candidate | null {
    return (this.#db.select().from(issueCandidate).where(eq(issueCandidate.id, id)).get() as Candidate | undefined) ?? null;
  }

  /** 아직 사라지지 않은 문제(고른 것과 닫은 것도) */
  live(project: string): Candidate[] {
    return this.#db
      .select()
      .from(issueCandidate)
      .where(and(eq(issueCandidate.projectPath, project), isNull(issueCandidate.endedAt)))
      .orderBy(asc(issueCandidate.id))
      .all() as Candidate[];
  }

  /** 사용자가 고르기를 기다리는 후보, 새것부터 */
  open(projects: readonly string[]): Candidate[] {
    return this.#db
      .select()
      .from(issueCandidate)
      .where(and(inArray(issueCandidate.projectPath, [...projects]), eq(issueCandidate.state, 'OPEN'), isNull(issueCandidate.endedAt)))
      .orderBy(desc(issueCandidate.id))
      .all() as Candidate[];
  }

  update(id: number, patch: Partial<Pick<Candidate, 'ref' | 'title' | 'body' | 'url' | 'state' | 'issueNumber' | 'endedAt'>>): void {
    this.#db
      .update(issueCandidate)
      .set({ ...patch, updatedAt: new Date(this.#now()) })
      .where(eq(issueCandidate.id, id))
      .run();
  }
}
