import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, desc, eq } from 'drizzle-orm';

import type {
  Ask,
  AxisCoverage,
  CheckVerdict,
  ClaimAssessment,
  CompareAxis,
  CorrectedStance,
  Evidence,
  FindingSource,
  OverlapCheck,
  Positioning,
  Relation,
  Stance,
  TodoOrigin,
} from '../api/research.ts';
import { STANCE_LABELS, STANDING_NEEDS } from '../api/research.ts';
import type { ResearchDb } from '../db/open.ts';
import { comparison, type ComparisonRow, experiment, finding, type FindingRow, todo, type TodoRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { ReferenceService } from '../reference/reference-service.ts';
import {
  carryChecks,
  checkedComparison,
  countPapers,
  type EvidenceInput,
  evidenceOf,
  keepSettled,
  numbered,
  settledEvidence,
  type VerifyTodo,
} from './evidence.ts';

export interface FindingInput {
  readonly text: string;
  readonly sourceKind: FindingSource;
  readonly sourceId: string | null;
}

export interface ComparisonInput {
  readonly referenceId: number;
  readonly relation: Relation;
  readonly similarities: readonly string[];
  readonly differences: readonly string[];
  readonly opportunities: readonly string[];
  readonly relevance: number;
  readonly overlap: number;
  readonly theme: string;
  readonly gist: string;
  readonly evidence: readonly EvidenceInput[];
  readonly coverage: readonly AxisCoverage[];
  /** 앞 비교에서 원문으로 확인한 판단 가운데 남길 것. */
  readonly kept?: readonly Evidence[];
}

/** 검증하는 동안 비교가 바뀌었는지 가리는 표시와 검증할 것. */
export interface VerifyTarget {
  readonly referenceId: number;
  readonly comparedAt: number;
  readonly todo: VerifyTodo;
}

export interface VerificationInput {
  /** 검증한 쪽이 직접 매긴 겹침. 처음 값과 같으면 확인된 것이다. */
  readonly overlap: Pick<OverlapCheck, 'overlap' | 'note'> | null;
  readonly items: readonly {
    readonly id: string;
    readonly verdict: CheckVerdict;
    readonly quote: string;
    readonly page: number;
    readonly correction: string | null;
    /** `DIFFERS` 일 때 고친 해석의 뜻. */
    readonly stance: CorrectedStance | null;
    readonly claim: string | null;
  }[];
}

/** 발견, 할 일, 비교와 그 검증, 차별점과 공백, 방향 점검. */
export class RecordService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #projects: ProjectService;
  readonly #references: ReferenceService;

  constructor(db: ResearchDb, events: RecordEvents, projects: ProjectService, references: ReferenceService) {
    this.#db = db;
    this.#events = events;
    this.#projects = projects;
    this.#references = references;
  }

  /** 한 줄 발견. 출처 id 가 있으면 그 프로젝트에 있는지 본다(논문 = 참고 문헌 id, 실험 = 실험 id). */
  addFinding(projectId: number, input: FindingInput, jobId: number | null = null): FindingRow {
    this.#projects.get(projectId);
    const text = oneLine(input.text);
    const sourceId = input.sourceId === null || input.sourceId.trim() === '' ? null : input.sourceId.trim();
    if (sourceId !== null && input.sourceKind === 'PAPER') {
      this.#references.inProject(projectId, idOf(sourceId, '참고 문헌'));
    }
    if (sourceId !== null && input.sourceKind === 'EXPERIMENT') {
      const id = idOf(sourceId, '실험');
      const found = this.#db
        .select({ id: experiment.id })
        .from(experiment)
        .where(and(eq(experiment.id, id), eq(experiment.projectId, projectId)))
        .get();
      if (found === undefined) {
        throw new InputError(`이 프로젝트에 실험 id ${id}가 없습니다.`);
      }
    }
    const row = this.#db.insert(finding).values({ projectId, text, sourceKind: input.sourceKind, sourceId, jobId }).returning().get();
    this.#events.publish(projectId, 'finding', row.id, jobId);
    return row;
  }

  findings(projectId: number, limit = 200): FindingRow[] {
    return this.#db.select().from(finding).where(eq(finding.projectId, projectId)).orderBy(desc(finding.id)).limit(limit).all();
  }

  finding(id: number): FindingRow {
    const row = this.#db.select().from(finding).where(eq(finding.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`발견 ${id}가 없습니다.`);
    }
    return row;
  }

  removeFinding(id: number): void {
    const row = this.finding(id);
    this.#db.delete(finding).where(eq(finding.id, id)).run();
    this.#events.publish(row.projectId, 'finding', id);
  }

  addTodo(projectId: number, text: string, origin: TodoOrigin, jobId: number | null = null): TodoRow {
    this.#projects.get(projectId);
    const row = this.#db
      .insert(todo)
      .values({ projectId, text: oneLine(text), origin, jobId })
      .returning()
      .get();
    this.#events.publish(projectId, 'todo', row.id, jobId);
    return row;
  }

  /** 열린 할 일 먼저(오래된 것부터), 그다음 끝낸 것(최근부터). */
  todos(projectId: number): TodoRow[] {
    const rows = this.#db.select().from(todo).where(eq(todo.projectId, projectId)).all();
    const open = rows.filter((t) => !t.done).sort((a, b) => a.id - b.id);
    const done = rows.filter((t) => t.done).sort((a, b) => (b.doneAt?.getTime() ?? 0) - (a.doneAt?.getTime() ?? 0));
    return [...open, ...done];
  }

  setTodoDone(id: number, done: boolean): TodoRow {
    const row = this.todo(id);
    this.#db
      .update(todo)
      .set({ done, doneAt: done ? new Date() : null })
      .where(eq(todo.id, id))
      .run();
    this.#events.publish(row.projectId, 'todo', id);
    return this.todo(id);
  }

  removeTodo(id: number): void {
    const row = this.todo(id);
    this.#db.delete(todo).where(eq(todo.id, id)).run();
    this.#events.publish(row.projectId, 'todo', id);
  }

  todo(id: number): TodoRow {
    const row = this.#db.select().from(todo).where(eq(todo.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`할 일 ${id}가 없습니다.`);
    }
    return row;
  }

  /** 참고 문헌마다 하나. 다시 비교하면 덮어쓰되, 판단이 그대로인 것의 원문 검증은 이어 쓴다. */
  saveComparison(projectId: number, input: ComparisonInput, jobId: number | null = null): ComparisonRow {
    const ref = this.#references.inProject(projectId, input.referenceId);
    const axes = (this.#projects.get(projectId).compareAxes ?? []).map((a) => a.name);
    const given = new Map(input.coverage.map((c) => [oneLine(c.axis), c.level]));
    const missing = axes.filter((a) => !given.has(a));
    const unknown = [...given.keys()].filter((a) => !axes.includes(a));
    if (missing.length + unknown.length > 0) {
      throw new InputError(
        axes.length === 0
          ? '비교 기준이 아직 없습니다. set_comparison_axes로 먼저 정하세요.'
          : `coverage는 정해 둔 기준을 이름 그대로 모두 담아야 합니다: ${axes.join(', ')}`,
      );
    }
    const evidence = input.evidence.map((e) => ({ ...e, claim: e.claim === null ? null : oneLine(e.claim), point: oneLine(e.point) }));
    const fullText = ref.analysis !== null && ref.file !== null;
    if (fullText && evidence.some((e) => e.quote === null || e.page === null)) {
      throw new InputError(
        'PDF가 있는 문헌의 evidence에는 quote(원문 문장 그대로)와 page(PDF의 쪽)가 있어야 합니다. PDF를 Read로 읽어 확인하세요.',
      );
    }
    const before = this.#comparison(projectId, input.referenceId);
    const overlapSame = before !== null && before.overlap === input.overlap;
    const values = {
      relation: input.relation,
      similarities: [...input.similarities],
      differences: [...input.differences],
      opportunities: [...input.opportunities],
      relevance: input.relevance,
      overlap: input.overlap,
      theme: oneLine(input.theme),
      gist: oneLine(input.gist),
      supports: null,
      evidence: keepSettled(carryChecks(before === null ? [] : evidenceOf(before), numbered(evidence)), input.kept ?? []),
      overlapCheck: overlapSame ? before.overlapCheck : null,
      coverage: axes.map((axis) => ({ axis, level: given.get(axis)! })),
      basis: ref.analysis === null ? ('ABSTRACT' as const) : ('FULL_TEXT' as const),
      jobId,
      createdAt: new Date(),
    };
    const row = this.#db
      .insert(comparison)
      .values({ projectId, referenceId: input.referenceId, ...values })
      .onConflictDoUpdate({ target: comparison.referenceId, set: values })
      .returning()
      .get();
    this.#events.publish(projectId, 'comparison', row.id, jobId);
    return row;
  }

  /** 그 문헌을 다시 비교할 때 남길지 정해야 하는 앞 판단. */
  settled(projectId: number, referenceId: number, claims: readonly string[]): readonly Evidence[] {
    const row = this.#comparison(projectId, referenceId);
    const ref = this.#references.inProject(projectId, referenceId);
    return row === null ? [] : settledEvidence(checkedComparison(row, ref, this.#projects.get(projectId).root), claims);
  }

  #comparison(projectId: number, referenceId: number): ComparisonRow | null {
    return (
      this.#db
        .select()
        .from(comparison)
        .where(and(eq(comparison.projectId, projectId), eq(comparison.referenceId, referenceId)))
        .get() ?? null
    );
  }

  /** 원문 검증의 결과. 처음 판단은 남기고 맞는지와 고친 해석을 덧붙인다. */
  saveVerification(projectId: number, target: VerifyTarget, input: VerificationInput, jobId: number | null = null): ComparisonRow {
    const row = this.#comparison(projectId, target.referenceId);
    if (row === null || row.createdAt.getTime() !== target.comparedAt) {
      throw new InputError('검증하는 동안 비교가 바뀌었습니다. 기록하지 말고 끝내세요.');
    }
    const given = new Map(input.items.map((i) => [i.id, i]));
    const wanted = target.todo.evidence.map((e) => e.id);
    if (given.size !== input.items.length || given.size !== wanted.length || wanted.some((id) => !given.has(id))) {
      throw new InputError(`items는 검증할 판단을 번호마다 하나씩 모두 담아야 합니다: ${wanted.join(', ') || '없음(빈 목록)'}`);
    }
    const wordless = input.items.filter((i) => i.verdict === 'DIFFERS' && i.correction === null).map((i) => i.id);
    if (wordless.length > 0) {
      throw new InputError(`해석이 다르면 correction에 원문대로 고친 해석을 적으세요: ${wordless.join(', ')}`);
    }
    const vague = input.items.filter((i) => i.verdict === 'DIFFERS' && i.stance === null).map((i) => i.id);
    if (vague.length > 0) {
      throw new InputError(`해석이 다르면 고친 해석이 내 주장에 갖는 뜻을 stance에 적으세요: ${vague.join(', ')}`);
    }
    if (target.todo.overlap && input.overlap === null) {
      throw new InputError('겹침 정도도 검증해 overlap에 적으세요.');
    }
    const overlapCheck: OverlapCheck | null =
      target.todo.overlap && input.overlap !== null
        ? {
            overlap: input.overlap.overlap,
            verdict: input.overlap.overlap === row.overlap ? 'CONFIRMED' : 'DIFFERS',
            note: oneLine(input.overlap.note),
          }
        : row.overlapCheck;
    const evidence = evidenceOf(row).map((e) => {
      const check = given.get(e.id);
      const { correctedStance: _, ...first } = e;
      return check === undefined
        ? e
        : {
            ...first,
            ...(check.verdict === 'DIFFERS' && check.stance !== null ? { correctedStance: check.stance } : {}),
            verdict: check.verdict,
            quote: check.quote,
            page: check.page,
            correction: check.verdict === 'DIFFERS' && check.correction !== null ? oneLine(check.correction) : null,
            claim: e.claim ?? (check.claim === null ? null : oneLine(check.claim)),
          };
    });
    const saved = this.#db
      .update(comparison)
      .set({ evidence, overlapCheck, verifiedAt: new Date(), verifiedSource: target.todo.source })
      .where(eq(comparison.id, row.id))
      .returning()
      .get();
    this.#events.publish(projectId, 'comparison', row.id, jobId);
    return saved ?? row;
  }

  /** 주장마다 하나. 프로젝트에 마지막 점검만 남는다. */
  /** 주장마다의 점검과 연구자가 정할 것. 사람이 고친 주장의 이름은 지킨다. */
  saveClaimCheck(
    projectId: number,
    items: readonly ClaimAssessment[],
    asks: readonly Omit<Ask, 'id' | 'answer'>[] = [],
    jobId: number | null = null,
  ): void {
    if (new Set(items.map((i) => i.claim)).size !== items.length) {
      throw new InputError('같은 주장을 두 번 적었습니다.');
    }
    for (const id of items.flatMap((i) => i.referenceIds)) {
      this.#references.inProject(projectId, id);
    }
    this.#checkStandings(projectId, items);
    for (const a of asks) {
      if (a.recommend !== null && a.recommend >= a.options.length) {
        throw new InputError(`「${a.question}」의 recommend 가 선택지에 없는 번호입니다.`);
      }
    }
    const names = this.#projects.get(projectId).claimCheck?.names;
    const checkedAt = Date.now();
    this.#projects.setClaimCheck(
      projectId,
      {
        items,
        asks: asks.map((a, i) => ({ ...a, id: `${checkedAt}-${i}`, answer: null })),
        ...(names === undefined ? {} : { names }),
        checkedAt,
        compared: this.comparisons(projectId).length,
      },
      jobId,
    );
  }

  /** 판단은 기록의 편수와 맞아야 한다. 화면에 「어긋나는 연구 있음」과 「어긋남 0편」이 함께 나오지 않게 한다. */
  #checkStandings(projectId: number, items: readonly ClaimAssessment[]): void {
    const { root } = this.#projects.get(projectId);
    const refs = new Map(this.#references.list(projectId).map((r) => [r.id, r]));
    const papers = this.comparisons(projectId).flatMap((row) => {
      const ref = refs.get(row.referenceId);
      return ref === undefined ? [] : [checkedComparison(row, ref, root).evidence];
    });
    const wrong = items.flatMap(({ claim, standing }) => {
      const stance = STANDING_NEEDS[standing];
      return stance === null || countPapers(papers, claim, stance).confirmed > 0
        ? []
        : [`${claim} ${standing}: 원문을 확인한 「${STANCE_LABELS[stance]}」 기록이 없습니다`];
    });
    if (wrong.length > 0) {
      throw new InputError(`${wrong.join('. ')}. OPEN으로 두고, 기록 밖에서 본 것은 summary에 적으세요.`);
    }
  }

  comparisons(projectId: number): ComparisonRow[] {
    return this.#db
      .select()
      .from(comparison)
      .where(eq(comparison.projectId, projectId))
      .orderBy(desc(comparison.relevance), comparison.id)
      .all();
  }

  /** 비교표의 열. 이름은 한 줄로 접고 겹치면 거부한다. */
  saveAxes(projectId: number, axes: readonly CompareAxis[], jobId: number | null = null): CompareAxis[] {
    const clean = axes.map((a) => ({ name: oneLine(a.name), description: oneLine(a.description) }));
    if (new Set(clean.map((a) => a.name)).size !== clean.length) {
      throw new InputError('비교 기준의 이름이 겹칩니다.');
    }
    this.#projects.setCompareAxes(projectId, clean, jobId);
    return clean;
  }

  savePositioning(projectId: number, positioning: Positioning, jobId: number | null = null): void {
    this.#projects.setPositioning(
      projectId,
      { differentiators: positioning.differentiators.map(oneLine), gaps: positioning.gaps.map(oneLine) },
      jobId,
    );
  }
}

/** 기록의 한 줄: 줄바꿈을 공백으로. */
export function oneLine(text: string): string {
  return text.replace(/\s*\n+\s*/g, ' ').trim();
}

function idOf(raw: string, what: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new InputError(`${what} 출처 id는 숫자여야 합니다: ${raw}`);
  }
  return n;
}
