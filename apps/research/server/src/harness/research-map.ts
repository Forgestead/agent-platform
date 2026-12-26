import {
  type GovernanceEntry,
  type GovernanceView,
  RETIRED_STATE,
  RUN_PURPOSE_LABELS,
  RUN_STATE_LABELS,
  taskProgress,
} from '../api/harness.ts';
import { EXPERIMENT_STATUS_LABELS } from '../api/research.ts';
import type { AttemptsView, AttemptView, MapClaim, MapEvidence, ResearchMap } from '../api/study.ts';
import type { ExperimentRow, HarnessDecisionRow, HarnessRunRow, HarnessTaskRow } from '../db/schema.ts';
import { claimStatuses, type ClaimTrial } from './claim-status.ts';
import { evidenceDigest } from './evidence-check.ts';
import { idList, targetClaims } from './goal.ts';
import { evidenceFiles } from './governance.ts';

/** 연구 지도(주장마다 이어진 기준, 근거, 작업, 문헌, 빈 곳)와 시도 목록. 기록에서만 만든다(순수 계산). */

const TASKS = 8;
const live = (e: GovernanceEntry) => !(e.fields['상태'] ?? '').startsWith(RETIRED_STATE);
/** 주장마다의 문헌 수를 세는 함수. */
export type PaperCount = (claim: string) => MapClaim['papers'];

export function researchMap(d: {
  readonly snap: GovernanceView;
  readonly verified: ReadonlySet<string>;
  readonly trials: readonly ClaimTrial[];
  readonly tasks: readonly HarnessTaskRow[];
  readonly decisions: readonly HarnessDecisionRow[];
  readonly papers: PaperCount;
}): ResearchMap {
  const { snap } = d;
  const evidence = snap.evidence.filter(live).map((e) => ({
    claims: idList(e.fields['주장']),
    view: {
      id: e.id,
      title: e.title,
      direction: e.fields['방향'] ?? '',
      verified: d.verified.has(evidenceDigest(e)),
      source: evidenceFiles(e),
    } satisfies MapEvidence,
  }));
  const claims = claimStatuses(snap, d.verified, d.trials).map((c): MapClaim => {
    const papers = d.papers(c.id);
    return {
      ...c,
      criteriaTitles: snap.criteria
        .filter((e) => live(e) && idList(e.fields['주장']).includes(c.id))
        .map((e) => ({ id: e.id, title: e.title, confirmed: c.criteria.includes(e.id) })),
      evidence: evidence.filter((e) => e.claims.includes(c.id)).map((e) => e.view),
      tasks: d.tasks
        .filter((t) => targetClaims(snap, t.claims).includes(c.id))
        .slice(0, TASKS)
        .map((t) => ({ id: t.id, title: t.title, label: taskProgress(t.state).label, tone: taskProgress(t.state).tone })),
      papers,
      decisions: d.decisions
        .filter((x) => x.replacedBy === null && x.claims.includes(c.id))
        .slice(0, TASKS)
        .map((x) => ({ id: x.id, title: `${x.title}: ${x.outcome}` })),
      gaps: [
        ...(c.criteria.length === 0 ? ['확정된 판정 기준이 없습니다'] : []),
        ...(c.support.total + c.refute.total === 0 ? ['뒷받침하거나 반대하는 근거가 없습니다'] : []),
        ...(c.support.total + c.refute.total > 0 && c.support.verified + c.refute.verified === 0
          ? ['근거가 독립 검증을 통과하지 않았습니다']
          : []),
        ...(papers.support + papers.refute + papers.overlap === 0 ? ['연결된 선행연구가 없습니다'] : []),
      ],
    };
  });
  const known = new Set(claims.map((c) => c.id));
  const core = snap.charter.find((e) => e.id === 'CC');
  return {
    core: core === undefined ? null : (core.fields['문장'] ?? core.title),
    claims,
    loose: evidence.filter((e) => !e.claims.some((id) => known.has(id))).map((e) => e.view),
  };
}

/** 실험을 시도한 것 전부, 오래된 것부터. 실패와 중단도 같은 줄에 놓는다. */
export function attempts(d: {
  readonly snap: GovernanceView;
  readonly runs: readonly HarnessRunRow[];
  readonly tasks: ReadonlyMap<number, HarnessTaskRow>;
  readonly experiments: readonly ExperimentRow[];
  /** 독립 검증까지 맞은 직접 실행 실험. */
  readonly checked: (e: ExperimentRow) => boolean;
}): AttemptsView {
  const items: AttemptView[] = [
    ...d.runs.map((r): AttemptView => {
      const task = r.taskId === null ? undefined : d.tasks.get(r.taskId);
      const passed = task !== undefined && ['PUBLISHING', 'MERGED', 'CONCLUDED'].includes(task.state);
      const result =
        r.state === 'DONE' ? (passed ? 'verified' : 'done') : r.state === 'FAILED' || r.state === 'STOPPED' ? 'failed' : 'open';
      return {
        key: `r${r.id}`,
        group: r.profile,
        title: `${r.profile} #${r.id}`,
        at: r.startedAt.getTime(),
        claims: r.claims ?? [],
        judge: r.purpose === 'judge',
        result,
        label: `${RUN_STATE_LABELS[r.state]}${r.purpose === null ? '' : `, ${RUN_PURPOSE_LABELS[r.purpose]}`}${result === 'verified' ? ', 검증 통과' : ''}`,
        disturbed: (r.disturbances ?? []).length > 0,
        runId: r.id,
        experimentId: null,
      };
    }),
    ...d.experiments
      .filter((e) => e.startedAt !== null)
      .map((e): AttemptView => {
        const result = e.status === 'DONE' ? (d.checked(e) ? 'verified' : 'done') : e.status === 'FAILED' ? 'failed' : 'open';
        return {
          key: `e${e.id}`,
          group: '직접 실행',
          title: `${String(e.no).padStart(3, '0')} ${e.title}`,
          at: e.startedAt?.getTime() ?? 0,
          claims: e.claims ?? [],
          judge: e.purpose === 'judge',
          result,
          label: `${EXPERIMENT_STATUS_LABELS[e.status]}${e.purpose === null ? '' : `, ${RUN_PURPOSE_LABELS[e.purpose]}`}${result === 'verified' ? ', 검증 통과' : ''}`,
          disturbed: false,
          runId: null,
          experimentId: e.id,
        };
      }),
  ].sort((a, b) => a.at - b.at);
  return {
    items,
    claims: claimStatuses(d.snap, new Set(), []).map((c) => ({ id: c.id, title: c.title, standing: c.standing })),
  };
}
