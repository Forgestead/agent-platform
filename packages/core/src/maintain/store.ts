import { and, asc, count, desc, eq, inArray, isNotNull, lt, max } from 'drizzle-orm';

import type { MaintainThreadRow } from '../api/maintain.ts';
import type { Db } from '../db/database.ts';
import { type MaintainTurn, maintainTurn } from './schema.ts';

/** 바꿀 수 있는 칸(요청, 대화, 모델은 접수 때 정해진다). */
export type MaintainPatch = Partial<Omit<MaintainTurn, 'id' | 'threadId' | 'question' | 'model' | 'createdAt' | 'updatedAt'>>;

/** `maintain_turn` 질의. dev-agent `maintain/store.ts` 에서 옮겼다. */
export class MaintainStore {
  readonly #db: Db;
  readonly #now: () => number;

  constructor(db: Db, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  /** 넣는다. `threadId` 가 null 이면 새 대화다(대화 id 를 자기 id 로 맞춘다). */
  insert(question: string, threadId: number | null, model: string | null): MaintainTurn {
    const at = new Date(this.#now());
    return this.#db.transaction((tx) => {
      const row = tx
        .insert(maintainTurn)
        .values({ question, threadId: threadId ?? 0, model, state: 'NEW', createdAt: at, updatedAt: at })
        .returning()
        .get();
      return threadId !== null
        ? row
        : tx.update(maintainTurn).set({ threadId: row.id }).where(eq(maintainTurn.id, row.id)).returning().get()!;
    });
  }

  update(id: number, patch: MaintainPatch): MaintainTurn {
    const row = this.#db
      .update(maintainTurn)
      .set({ ...patch, updatedAt: new Date(this.#now()) })
      .where(eq(maintainTurn.id, id))
      .returning()
      .get();
    if (row === undefined) {
      throw new Error(`플랫폼 관리 요청이 없습니다: #${id}`);
    }
    return row;
  }

  find(id: number): MaintainTurn | null {
    return this.#db.select().from(maintainTurn).where(eq(maintainTurn.id, id)).get() ?? null;
  }

  /** 대화의 요청 전부(오래된 순). */
  thread(threadId: number): MaintainTurn[] {
    return this.#db.select().from(maintainTurn).where(eq(maintainTurn.threadId, threadId)).orderBy(asc(maintainTurn.id)).all();
  }

  /** 접수했거나 도는 요청(오래된 순). */
  active(): MaintainTurn[] {
    return this.#db
      .select()
      .from(maintainTurn)
      .where(inArray(maintainTurn.state, ['NEW', 'RUNNING']))
      .orderBy(asc(maintainTurn.id))
      .all();
  }

  /** 이 대화에서 앞선 요청이 연 세션. 없으면 null(새 세션). */
  lastSession(threadId: number, beforeId: number): string | null {
    const row = this.#db
      .select({ sessionId: maintainTurn.sessionId })
      .from(maintainTurn)
      .where(and(eq(maintainTurn.threadId, threadId), lt(maintainTurn.id, beforeId), isNotNull(maintainTurn.sessionId)))
      .orderBy(desc(maintainTurn.id))
      .limit(1)
      .get();
    return row?.sessionId ?? null;
  }

  /** 대화 목록(최근 순): 첫 요청이 제목, 마지막 요청의 상태가 대화의 상태. */
  threads(limit: number): MaintainThreadRow[] {
    const groups = this.#db
      .select({ id: maintainTurn.threadId, turns: count(), lastId: max(maintainTurn.id) })
      .from(maintainTurn)
      .groupBy(maintainTurn.threadId)
      .orderBy(desc(max(maintainTurn.id)))
      .limit(limit)
      .all();
    return groups.flatMap((g) => {
      const first = this.find(g.id);
      const last = this.find(g.lastId ?? g.id);
      return first === null || last === null
        ? []
        : [{ id: g.id, turns: g.turns, title: first.question, state: last.state, updatedAt: last.updatedAt.getTime() }];
    });
  }
}
