import type { AttemptsView, JournalView, ResearchMap } from '../api/study.ts';
import { experimentCheck } from '../experiment/check.ts';
import type { ExperimentService } from '../experiment/experiment-service.ts';
import type { PaperStore } from '../paper/paper-store.ts';
import type { ProjectService } from '../project/project-service.ts';
import { checkedComparison, countPapers } from '../record/evidence.ts';
import type { RecordService } from '../record/record-service.ts';
import type { ReferenceService } from '../reference/reference-service.ts';
import type { SubmissionStore } from '../submission/submission-store.ts';
import type { AuditStore } from './audit-store.ts';
import type { DecisionStore } from './decisions.ts';
import type { HarnessService } from './harness-service.ts';
import { journal } from './journal.ts';
import type { MarkStore } from './mark-store.ts';
import { attempts, researchMap } from './research-map.ts';
import type { HarnessStore } from './store.ts';

const ALL = 10_000;

export interface MemoryDeps {
  readonly store: HarnessStore;
  readonly harness: HarnessService;
  readonly decisions: DecisionStore;
  readonly marks: MarkStore;
  readonly audits: AuditStore;
  readonly papers: PaperStore;
  readonly submissions: SubmissionStore;
  readonly experiments: ExperimentService;
  readonly records: RecordService;
  readonly references: ReferenceService;
  readonly projects: ProjectService;
}

/** 쌓인 기록에서 연구 지도, 일지, 시도를 만든다. 여기서는 읽기만 하고, 계산은 순수 함수가 한다. */
export class StudyMemory {
  readonly #d: MemoryDeps;

  constructor(deps: MemoryDeps) {
    this.#d = deps;
  }

  async map(projectId: number): Promise<ResearchMap> {
    const { store, harness, decisions } = this.#d;
    const papers = this.#papers(projectId);
    return researchMap({
      snap: await harness.governance(projectId),
      verified: store.verifiedDigests(projectId),
      trials: store.trials(projectId),
      tasks: store.tasks(projectId, ALL),
      decisions: decisions.list(projectId),
      papers: (claim) => ({
        support: countPapers(papers, claim, 'SUPPORTS').total,
        refute: countPapers(papers, claim, 'CONTRADICTS').total,
        overlap: countPapers(papers, claim, 'OVERLAPS').total,
      }),
    });
  }

  #papers(projectId: number) {
    const { records, references, projects } = this.#d;
    const { root } = projects.get(projectId);
    const refs = new Map(references.list(projectId).map((r) => [r.id, r]));
    return records.comparisons(projectId).flatMap((row) => {
      const ref = refs.get(row.referenceId);
      return ref === undefined ? [] : [checkedComparison(row, ref, root).evidence];
    });
  }

  async attempts(projectId: number): Promise<AttemptsView> {
    const { store, harness, experiments } = this.#d;
    return attempts({
      snap: await harness.governance(projectId),
      runs: store.runs(projectId, ALL),
      tasks: new Map(store.tasks(projectId, ALL).map((t) => [t.id, t])),
      experiments: experiments.list(projectId),
      checked: (e) => experimentCheck(e)?.tone === 'ok',
    });
  }

  async journal(projectId: number, month: string | null): Promise<JournalView> {
    const { store, harness, decisions, marks, audits, papers, submissions, experiments, records, references } = this.#d;
    return journal(
      {
        snap: await harness.governance(projectId),
        marks: marks.list(projectId),
        decisions: decisions.list(projectId),
        tasks: store.tasks(projectId, ALL),
        runs: store.runs(projectId, ALL),
        experiments: experiments.list(projectId),
        audits: audits.list(projectId, 1000),
        passes: [...papers.passes(projectId, 'trace', 1000), ...papers.passes(projectId, 'review', 1000)],
        versions: papers.versions(projectId),
        submissions: submissions.submissions(projectId),
        venues: new Map(submissions.venues(projectId).map((v) => [v.id, v.name])),
        findings: records.findings(projectId),
        references: references.list(projectId),
      },
      month,
      new Date(),
    );
  }
}
