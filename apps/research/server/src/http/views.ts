import type { Job, JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';

import type { HarnessJobKind } from '../api/harness.ts';
import type { JobKind } from '../api/research.ts';
import type {
  CandidateView,
  ComparisonView,
  ExperimentView,
  FindingView,
  JobEventView,
  JobView,
  ReferenceView,
  TodoView,
} from '../api/views.ts';
import type { CandidateRow, ComparisonRow, ExperimentRow, FindingRow, ReferenceRow, TodoRow } from '../db/schema.ts';
import { experimentCheck } from '../experiment/check.ts';
import { experimentDir } from '../experiment/plan-md.ts';
import { type CheckedComparison } from '../record/evidence.ts';
import { bibEntry } from '../reference/bib.ts';

/** DB 행 -> API 응답 모양. */

const ms = (d: Date | null): number | null => (d === null ? null : d.getTime());

export function jobView(job: Job): JobView {
  const projectId = Number(job.scope);
  const result = job.result as { text?: unknown } | null;
  const input = (job.input ?? {}) as { referenceId?: unknown; experimentId?: unknown };
  return {
    id: job.id,
    projectId: Number.isInteger(projectId) ? projectId : null,
    kind: job.kind as JobKind | HarnessJobKind,
    title: job.title,
    referenceId: typeof input.referenceId === 'number' ? input.referenceId : null,
    experimentId: typeof input.experimentId === 'number' ? input.experimentId : null,
    quiet: (input as { quiet?: unknown }).quiet === true,
    status: job.status,
    error: job.error,
    answer: typeof result?.text === 'string' ? result.text : null,
    createdAt: job.createdAt.getTime(),
    startedAt: ms(job.startedAt),
    finishedAt: ms(job.finishedAt),
    costUsd: job.costUsd,
    inputTokens: job.inputTokens + job.cacheReadTokens + job.cacheCreateTokens,
    outputTokens: job.outputTokens,
  };
}

export function eventView(e: JobEventRow, withDetail: boolean): JobEventView {
  return {
    id: e.id,
    jobId: e.jobId,
    at: e.at.getTime(),
    kind: e.kind,
    message: e.message,
    ...(withDetail ? { detail: e.detail } : {}),
  };
}

export function referenceView(r: ReferenceRow): ReferenceView {
  return {
    id: r.id,
    key: r.key,
    file: r.file,
    title: r.title,
    authors: r.authors,
    year: r.year,
    venue: r.venue,
    url: r.url,
    analysis: r.analysis,
    bibtex: bibEntry(r),
    status: r.status,
    addedBy: r.addedBy,
    note: r.note,
    memo: r.memo,
    createdAt: r.createdAt.getTime(),
  };
}

export function candidateView(c: CandidateRow): CandidateView {
  return {
    id: c.id,
    title: c.title,
    authors: c.authors,
    year: c.year,
    venue: c.venue,
    url: c.url,
    pdfUrl: c.pdfUrl,
    summary: c.summary,
    reason: c.reason,
    relevance: c.relevance,
    state: c.state,
    referenceId: c.referenceId,
    createdAt: c.createdAt.getTime(),
  };
}

export function comparisonView(c: ComparisonRow, ref: ReferenceRow, checked: CheckedComparison): ComparisonView {
  return {
    id: c.id,
    referenceId: c.referenceId,
    referenceKey: ref.key,
    referenceTitle: ref.title,
    referenceYear: ref.year,
    authors: ref.authors,
    venue: ref.venue,
    url: ref.url,
    file: ref.file,
    relation: c.relation,
    overlap: checked.overlap,
    overlapCheck:
      checked.overlapState === null
        ? null
        : {
            state: checked.overlapState,
            original: c.overlap,
            note: checked.overlapState === 'DIFFERS' ? (c.overlapCheck?.note ?? null) : null,
          },
    theme: c.theme,
    gist: c.gist,
    evidence: checked.evidence,
    backs: checked.evidence.some((e) => e.stance === 'SUPPORTS' && e.state !== 'DIFFERS'),
    coverage: c.coverage ?? [],
    basis: c.basis,
    similarities: c.similarities,
    differences: c.differences,
    opportunities: c.opportunities,
    relevance: c.relevance,
    createdAt: c.createdAt.getTime(),
  };
}

export function experimentView(e: ExperimentRow): ExperimentView {
  return {
    id: e.id,
    no: e.no,
    dir: experimentDir(e),
    title: e.title,
    hypothesis: e.hypothesis,
    plan: e.plan,
    status: e.status,
    papers: e.papers ?? [],
    metrics: e.metrics ?? [],
    artifacts: e.artifacts ?? [],
    conclusion: e.conclusion,
    verdict: e.verdict,
    verdictBy: e.verdictBy,
    claims: e.claims ?? [],
    purpose: e.purpose,
    criteria: e.criteria ?? [],
    check: experimentCheck(e),
    checked: e.checked,
    reproduction: e.reproduction,
    runInfo: e.runInfo,
    memo: e.memo,
    runJobId: e.runJobId,
    createdAt: e.createdAt.getTime(),
    startedAt: ms(e.startedAt),
    finishedAt: ms(e.finishedAt),
  };
}

export function findingView(f: FindingRow, sourceLabel: string | null): FindingView {
  return {
    id: f.id,
    text: f.text,
    sourceKind: f.sourceKind,
    sourceId: f.sourceId,
    sourceLabel,
    jobId: f.jobId,
    createdAt: f.createdAt.getTime(),
  };
}

export function todoView(t: TodoRow): TodoView {
  return { id: t.id, text: t.text, done: t.done, origin: t.origin, createdAt: t.createdAt.getTime() };
}
