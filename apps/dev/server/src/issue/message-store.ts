import { and, asc, eq, inArray } from 'drizzle-orm';

import type { Db } from '../db/open.ts';
import { issueMessage } from '../db/schema.ts';

/**
 * 이슈 작업 중에 사용자가 보낸 말의 저장소(`issue_message`). 전하지 못한 말이 다시 띄운 뒤에도 남게 한다.
 * 끝난 세션을 다시 시작하면 그 세션의 행은 `IssueSessionStore.restartIfFinished` 가 지운다.
 */

export type MessageRow = typeof issueMessage.$inferSelect;

export const QUEUED = 'QUEUED';
/** 도는 세션에 넣었지만 아직 읽었다는 신호가 없다. */
export const SENT = 'SENT';
export const DELIVERED = 'DELIVERED';
export const DROPPED = 'DROPPED';

export class SessionMessageStore {
  readonly #db: Db;
  readonly #now: () => number;

  constructor(db: Db, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  insert(sessionId: number, eventId: number, text: string): MessageRow {
    return this.#db
      .insert(issueMessage)
      .values({ sessionId, eventId, text, status: QUEUED, createdAt: new Date(this.#now()) })
      .returning()
      .get();
  }

  /** 그 세션의 말(보낸 순). `status` 를 주면 그 상태만. */
  list(sessionId: number, status: string | null = null): MessageRow[] {
    const own = eq(issueMessage.sessionId, sessionId);
    return this.#db
      .select()
      .from(issueMessage)
      .where(status === null ? own : and(own, eq(issueMessage.status, status)))
      .orderBy(asc(issueMessage.id))
      .all();
  }

  mark(ids: readonly number[], status: string): void {
    if (ids.length > 0) {
      this.#db
        .update(issueMessage)
        .set({ status })
        .where(inArray(issueMessage.id, [...ids]))
        .run();
    }
  }

  /** `from` 인 말을 모두 `to` 로. `sessionId` 가 null 이면 모든 세션. 바뀐 행을 돌려준다. */
  move(sessionId: number | null, from: readonly string[], to: string): MessageRow[] {
    const status = inArray(issueMessage.status, [...from]);
    return this.#db
      .update(issueMessage)
      .set({ status: to })
      .where(sessionId === null ? status : and(eq(issueMessage.sessionId, sessionId), status))
      .returning()
      .all();
  }

  /** 전하지 못한 말이 있는 세션 id. */
  sessionsWaiting(): number[] {
    return this.#db
      .selectDistinct({ id: issueMessage.sessionId })
      .from(issueMessage)
      .where(eq(issueMessage.status, QUEUED))
      .all()
      .map((r) => r.id);
  }
}
