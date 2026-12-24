import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { type ApprovalOption, type Submission } from '../api/harness.ts';
import { type Alternative, DECISION_SOURCE_LABELS, type DecisionSource, type DecisionView } from '../api/study.ts';
import type { ResearchDb } from '../db/open.ts';
import { harnessApproval, type HarnessApprovalRow, harnessDecision, type HarnessDecisionRow, type HarnessTaskRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';

export interface DecisionInput {
  readonly title: string;
  readonly outcome: string;
  readonly reason: string;
  readonly alternatives: readonly Alternative[];
  readonly claims: readonly string[];
  readonly source: DecisionSource;
  readonly approvalId?: number | null;
  readonly taskId?: number | null;
  readonly jobId?: number | null;
  /** 이 결정이 뒤집는 앞의 결정. */
  readonly replaces?: number | null;
}

/**
 * 결정 기록. 지우거나 고치지 않는다: 생각이 바뀌면 새 결정을 더하고 앞의 것에 잇는다. 사람이 승인 카드로 정한 것은 에이전트가
 * 뒤집지 못한다(R2).
 */
export class DecisionStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #now: () => number;

  constructor(db: ResearchDb, events: RecordEvents, now: () => number = Date.now) {
    this.#db = db;
    this.#events = events;
    this.#now = now;
  }

  /** 최근 것부터. */
  list(projectId: number): HarnessDecisionRow[] {
    return this.#db
      .select()
      .from(harnessDecision)
      .where(eq(harnessDecision.projectId, projectId))
      .orderBy(desc(harnessDecision.createdAt), desc(harnessDecision.id))
      .all();
  }

  /** 뒤집히지 않은 결정. */
  valid(projectId: number): HarnessDecisionRow[] {
    return this.list(projectId).filter((d) => d.replacedBy === null);
  }

  /** 에이전트가 뒤집어도 되는 결정인지 본다. 안 되면 까닭을 던진다. */
  requireReplaceable(projectId: number, id: number, byHuman = false): void {
    const old = this.list(projectId).find((d) => d.id === id);
    if (old === undefined) {
      throw new InputError(`결정 ${id}은 이 연구의 결정이 아닙니다.`);
    }
    if (old.replacedBy !== null) {
      throw new InputError(`결정 ${id}은 이미 결정 ${old.replacedBy}로 바뀌었습니다.`);
    }
    if (old.source === 'approval' && !byHuman) {
      throw new InputError(`결정 ${id}은 연구자가 정한 것입니다. 바꾸려면 request_approval의 replaces에 번호를 넣어 물으세요(R2).`);
    }
  }

  add(projectId: number, input: DecisionInput, at = new Date(this.#now())): HarnessDecisionRow {
    const { replaces, ...values } = input;
    const row = this.#db
      .insert(harnessDecision)
      .values({ projectId, ...values, alternatives: [...values.alternatives], claims: [...values.claims], createdAt: at })
      .returning()
      .get();
    if (replaces != null) {
      this.#db
        .update(harnessDecision)
        .set({ replacedBy: row.id })
        .where(and(eq(harnessDecision.id, replaces), eq(harnessDecision.projectId, projectId), isNull(harnessDecision.replacedBy)))
        .run();
    }
    this.#events.publish(projectId, 'h-decision', row.id, input.jobId ?? null);
    return row;
  }

  /** 사람이 승인 카드에서 정했다. */
  fromApproval(a: HarnessApprovalRow): void {
    if (a.state === 'PENDING') {
      return;
    }
    const options: readonly ApprovalOption[] = a.options ?? [];
    const picked = a.state === 'APPROVED' ? options[a.choice ?? -1] : undefined;
    this.add(
      a.projectId,
      {
        title: a.title,
        outcome: a.state === 'REJECTED' ? '거절' : (picked?.label ?? '승인'),
        reason: a.comment === null ? a.reason : `${a.comment}\n\n물은 까닭: ${a.reason}`,
        alternatives: options.filter((o) => o !== picked).map((o) => ({ text: o.label, why: o.effect })),
        claims: a.claims ?? [],
        source: 'approval',
        approvalId: a.id,
        taskId: a.taskId,
        replaces: a.state === 'APPROVED' ? a.replaces : null,
      },
      a.decidedAt ?? undefined,
    );
  }

  /** 검증을 통과한 작업이 하면서 정한 방법. 병합 알림이 두 번 와도 한 번만 남긴다. */
  fromTask(task: HarnessTaskRow): void {
    if (this.list(task.projectId).some((d) => d.source === 'task' && d.taskId === task.id)) {
      return;
    }
    const made = (task.submission as Submission | null)?.decisions ?? [];
    for (const d of made) {
      this.add(task.projectId, { ...d, claims: task.claims, source: 'task', taskId: task.id });
    }
  }

  /** 결정 기록이 없던 버전에서 정한 승인을 옮긴다. 여러 번 불러도 한 번만 남는다. */
  backfill(): number {
    const known = new Set(
      this.#db
        .select({ id: harnessDecision.approvalId })
        .from(harnessDecision)
        .all()
        .map((r) => r.id),
    );
    const missing = this.#db
      .select()
      .from(harnessApproval)
      .orderBy(harnessApproval.decidedAt)
      .all()
      .filter((a) => a.state !== 'PENDING' && !known.has(a.id));
    missing.forEach((a) => this.fromApproval(a));
    return missing.length;
  }
}

export function decisionView(d: HarnessDecisionRow): DecisionView {
  return {
    id: d.id,
    title: d.title,
    outcome: d.outcome,
    reason: d.reason,
    alternatives: d.alternatives,
    claims: d.claims,
    source: d.source,
    sourceLabel: DECISION_SOURCE_LABELS[d.source],
    approvalId: d.approvalId,
    taskId: d.taskId,
    replacedBy: d.replacedBy,
    at: d.createdAt.getTime(),
  };
}

const oneLine = (text: string, max: number) => {
  const flat = [...text.replace(/\s+/g, ' ').trim()];
  return flat.length <= max ? flat.join('') : `${flat.slice(0, max).join('')}…`;
};

/** 프롬프트에 싣는 결정 한 묶음. 버린 길을 함께 적어 다시 해 보지 않게 한다. */
export function decisionLines(d: HarnessDecisionRow): string {
  const dropped = d.alternatives.map((a) => `${oneLine(a.text, 80)}(${oneLine(a.why, 120)})`).join(', ');
  return `- 결정 ${d.id}${d.source === 'approval' ? '(연구자가 정함)' : ''} ${oneLine(d.title, 120)}: ${oneLine(d.outcome, 160)}. 까닭: ${oneLine(d.reason, 240)}${dropped === '' ? '' : `. 고르지 않은 길: ${dropped}`}`;
}
