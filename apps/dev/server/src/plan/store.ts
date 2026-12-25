import { and, asc, count, desc, eq, gte, inArray } from 'drizzle-orm';

import type { PlanIssueState, PlanState } from '../api/plan.ts';
import type { Db } from '../db/open.ts';
import { issueSession, plan, planIssue } from '../db/schema.ts';
import type { DraftIssue } from './draft.ts';

export type Plan = Omit<typeof plan.$inferSelect, 'state'> & { readonly state: PlanState };
export type PlanIssue = Omit<typeof planIssue.$inferSelect, 'state'> & { readonly state: PlanIssueState };

type PlanPatch = Partial<Pick<Plan, 'title' | 'summary' | 'state' | 'jobId' | 'note' | 'heldByUser'>>;
type IssuePatch = Partial<Pick<PlanIssue, 'issueNumber' | 'issueUrl' | 'state'>>;

/** `bot_setting` 의 키: 계획의 시간대와 하루 한도(core `AutoLimits` 의 JSON) */
export const KEY_PLAN_LIMITS = 'plan_limits';

/** 계획 저장소(`plan`, `plan_issue`). */
export class PlanStore {
  readonly #db: Db;
  readonly #now: () => number;

  constructor(db: Db, now: () => number = Date.now) {
    this.#db = db;
    this.#now = now;
  }

  insert(values: { readonly projectPath: string; readonly goal: string; readonly title: string; readonly jobId: number }): Plan {
    const at = new Date(this.#now());
    return this.#db
      .insert(plan)
      .values({ ...values, state: 'DRAFTING', createdAt: at, updatedAt: at })
      .returning()
      .get() as Plan;
  }

  find(id: number): Plan | null {
    return (this.#db.select().from(plan).where(eq(plan.id, id)).get() as Plan | undefined) ?? null;
  }

  /** 새것부터 */
  recent(limit: number): Plan[] {
    return this.#db.select().from(plan).orderBy(desc(plan.id)).limit(limit).all() as Plan[];
  }

  inStates(states: readonly PlanState[]): Plan[] {
    return this.#db
      .select()
      .from(plan)
      .where(inArray(plan.state, [...states]))
      .orderBy(asc(plan.id))
      .all() as Plan[];
  }

  update(id: number, patch: PlanPatch): void {
    this.#db
      .update(plan)
      .set({ ...patch, updatedAt: new Date(this.#now()) })
      .where(eq(plan.id, id))
      .run();
  }

  /** 순서대로 */
  issues(planId: number): PlanIssue[] {
    return this.#db.select().from(planIssue).where(eq(planIssue.planId, planId)).orderBy(asc(planIssue.position)).all() as PlanIssue[];
  }

  /** 그 시각부터 이슈 에이전트에 넘긴 이슈 수(사용자가 승인하며 시작한 것도 센다) */
  startedSince(at: Date): number {
    const row = this.#db
      .select({ n: count() })
      .from(planIssue)
      .innerJoin(plan, eq(plan.id, planIssue.planId))
      .innerJoin(issueSession, and(eq(issueSession.projectPath, plan.projectPath), eq(issueSession.issueNumber, planIssue.issueNumber)))
      .where(gte(issueSession.createdAt, at))
      .get();
    return row?.n ?? 0;
  }

  /** 이슈 목록을 통째로 바꾼다. 승인 전에만 부른다 */
  replaceIssues(planId: number, issues: readonly DraftIssue[]): void {
    this.#db.transaction((tx) => {
      tx.delete(planIssue).where(eq(planIssue.planId, planId)).run();
      if (issues.length > 0) {
        tx.insert(planIssue)
          .values(issues.map((i, position) => ({ planId, position, title: i.title, body: i.body, state: 'WAITING' })))
          .run();
      }
    });
  }

  updateIssue(issue: PlanIssue, patch: IssuePatch): void {
    this.#db.update(planIssue).set(patch).where(eq(planIssue.id, issue.id)).run();
    this.update(issue.planId, {});
  }
}
