import { JOB_KIND_LABELS, type JobKind } from '../api/research.ts';
import type { FindingView, OverviewView, TimelineItem } from '../api/views.ts';
import type { FindingRow } from '../db/schema.ts';
import type { HarnessStore } from '../harness/store.ts';
import { experimentView, findingView, jobView, todoView } from '../http/views.ts';
import type { JobService } from '../jobs/job-service.ts';
import type { ToolServices } from '../tools/research-tools.ts';

/** 에이전트가 남긴 발견의 출처 이름에 작업 기록도 쓴다. */
export interface OverviewServices extends ToolServices {
  readonly harnessStore: HarnessStore;
}

const TIMELINE = 20;
const FINDINGS = 8;

/** 현황 화면 한 장(설계 5.5 ①): 숫자 타일, 핵심 발견, 할 일, 실험 지표, 최근 활동. */
export function buildOverview(s: OverviewServices, jobs: JobService, projectId: number): OverviewView {
  const project = s.projects.get(projectId);
  const refs = s.references.list(projectId);
  const exps = s.experiments.list(projectId);
  const findings = s.records.findings(projectId);
  const timeline: TimelineItem[] = jobs.list(projectId, { limit: TIMELINE }).map((j) => ({ ...jobView(j), records: jobs.records(j.id) }));
  const pending = s.candidates.list(projectId, 'PENDING').length;
  const planning = jobs.planningCheck(projectId);
  const names = new Map<string, number>();
  for (const e of exps) {
    for (const m of e.metrics ?? []) {
      names.set(m.name, (names.get(m.name) ?? 0) + 1);
    }
  }
  return {
    project: s.projects.view(project),
    counts: {
      referencesDone: refs.filter((r) => r.status === 'DONE').length,
      referencesTotal: refs.length,
      candidatesPending: pending,
      experimentsDone: exps.filter((e) => e.status === 'DONE').length,
      experimentsFailed: exps.filter((e) => e.status === 'FAILED').length,
      experimentsActive: exps.filter((e) => e.status === 'PLANNED' || e.status === 'APPROVED' || e.status === 'RUNNING').length,
      findings: findings.length,
    },
    waiting: {
      // 승인 대기: 계획 상태이고 그 계획 작업(재계획)이 줄에 있거나 돌지 않는 것
      experiments: exps
        .filter((e) => e.status === 'PLANNED' && !planning(e))
        .sort((a, b) => a.no - b.no)
        .map((e) => ({ id: e.id, no: e.no, title: e.title })),
      runs: blockedRuns(s.harnessStore, projectId),
      candidates: pending,
      failedReferences: refs.filter((r) => r.status === 'FAILED').map((r) => ({ id: r.id, title: r.title })),
    },
    findings: findings.slice(0, FINDINGS).map((f) => labeledFinding(s, jobs, f)),
    todos: s.records.todos(projectId).map(todoView),
    metrics: {
      names: [...names.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([n]) => n),
      experiments: exps
        .filter((e) => (e.metrics ?? []).length > 0)
        .sort((a, b) => a.no - b.no)
        .map((e) => {
          const v = experimentView(e);
          return { id: v.id, no: v.no, title: v.title, status: v.status, metrics: v.metrics };
        }),
    },
    timeline,
  };
}

/** 사람이 도와야 시작하는 실험. 다른 에이전트를 기다리는 것은 저절로 풀려 뺀다. */
export function blockedRuns(store: HarnessStore, projectId: number): OverviewView['waiting']['runs'] {
  return store
    .activeRuns()
    .filter((r) => r.projectId === projectId && r.wait !== null && r.wait.kind !== 'agents' && r.wait.kind !== 'hours')
    .map((r) => ({ id: r.id, profile: r.profile, text: r.wait?.text ?? '' }));
}

/** 0.3.0 앞 대화 작업 제목의 머리(그때 종류 이름이 「대화」였다). */
const LEGACY_CHAT_PREFIX = '대화: ';

/**
 * 발견에 출처 이름을 붙인다(카드를 누르면 그 출처로 간다). 화면이 출처 종류(논문, 실험, 대화)를 앞에 붙이므로
 * 이름에는 종류를 다시 넣지 않는다(「실험 · 001 Base」, 「대화 · 정리해 줘」).
 */
export function labeledFinding(s: OverviewServices, jobs: JobService, f: FindingRow): FindingView {
  let label: string | null = null;
  const id = Number(f.sourceId);
  try {
    if (f.sourceId !== null && Number.isInteger(id)) {
      if (f.sourceKind === 'PAPER') {
        label = s.references.get(id).title;
      } else if (f.sourceKind === 'EXPERIMENT') {
        const e = s.experiments.get(id);
        label = `${String(e.no).padStart(3, '0')} ${e.title}`;
      } else if (f.sourceKind === 'TASK') {
        label = s.harnessStore.task(id).title;
      } else {
        const job = jobs.find(id);
        // 제목은 「종류 이름: 글」. 0.3.0 앞의 대화는 「대화: 」로 붙었다(지금은 「대화(웹): 」)
        const prefix = [`${JOB_KIND_LABELS[job.kind as JobKind]}: `, LEGACY_CHAT_PREFIX].find((x) => job.title.startsWith(x));
        label = prefix === undefined ? job.title : job.title.slice(prefix.length);
      }
    }
  } catch {
    label = null; // 출처가 지워졌다
  }
  return findingView(f, label);
}
