import {
  CLAIM_STANDING_LABELS,
  type ClaimChange,
  type ClaimStanding,
  type GovernanceView,
  RUN_STATE_LABELS,
  taskProgress,
  TERMINAL_TASK_STATES,
} from '../api/harness.ts';
import { RECOMMENDATION_LABELS } from '../api/paper.ts';
import { EXPERIMENT_STATUS_LABELS, VERDICT_LABELS } from '../api/research.ts';
import type { JournalEntry, JournalView, MonthSummary } from '../api/study.ts';
import { SUBMISSION_RESULT_LABELS } from '../api/submission.ts';
import type {
  ExperimentRow,
  FindingRow,
  HarnessAuditRow,
  HarnessDecisionRow,
  HarnessMarkRow,
  HarnessRunRow,
  HarnessTaskRow,
  PaperPassRow,
  PaperVersionRow,
  ReferenceRow,
  SubmissionRow,
} from '../db/schema.ts';
import { decisionView } from './decisions.ts';
import type { ClaimMark } from './loop-progress.ts';
import { claimChanges } from './recap.ts';

/** 연구 일지와 달마다의 요약. 글을 지어내지 않고 기록에 있는 것만 시간 순서로 놓는다(순수 계산). */
export interface JournalData {
  readonly snap: GovernanceView;
  readonly marks: readonly HarnessMarkRow[];
  readonly decisions: readonly HarnessDecisionRow[];
  readonly tasks: readonly HarnessTaskRow[];
  readonly runs: readonly HarnessRunRow[];
  readonly experiments: readonly ExperimentRow[];
  readonly audits: readonly HarnessAuditRow[];
  readonly passes: readonly PaperPassRow[];
  readonly versions: readonly PaperVersionRow[];
  readonly submissions: readonly SubmissionRow[];
  /** 투고처의 이름. */
  readonly venues: ReadonlyMap<number, string>;
  readonly findings: readonly FindingRow[];
  readonly references: readonly ReferenceRow[];
}

/** 이 PC 의 시각으로 `2026-12`. */
export const monthOf = (at: number | Date): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** 날짜만 아는 것은 그날 낮에 놓는다. */
const noon = (day: string): number => new Date(`${day}T12:00:00`).getTime();

const EMPTY = { claims: [], taskId: null, experimentId: null, runId: null, decision: null } as const;

export function changeText(c: ClaimChange): string {
  const now = CLAIM_STANDING_LABELS[c.to];
  const checked = c.verifiedNow === c.verifiedBefore ? '' : `, 검증된 근거 ${c.verifiedBefore}개에서 ${c.verifiedNow}개`;
  return c.from === c.to
    ? `${now}(그대로)${checked}`
    : `${c.from === null ? '새 주장' : CLAIM_STANDING_LABELS[c.from]}에서 ${now}${checked}`;
}

function toneOf(to: ClaimStanding): JournalEntry['tone'] {
  return to === 'SUPPORTED' ? 'ok' : to === 'OPEN' ? 'plain' : 'bad';
}

function entries(d: JournalData): JournalEntry[] {
  const claimMoves = d.marks.slice(1).flatMap((m, i) =>
    claimChanges(d.snap, d.marks[i]?.marks ?? {}, m.marks).map((c): JournalEntry => ({
      ...EMPTY,
      kind: 'claim',
      at: m.createdAt.getTime(),
      title: `${c.id} ${c.title}`.trim(),
      detail: changeText(c),
      tone: toneOf(c.to),
      claims: [c.id],
    })),
  );
  return [
    ...claimMoves,
    ...d.decisions.map((x): JournalEntry => ({
      ...EMPTY,
      kind: 'decision',
      at: x.createdAt.getTime(),
      title: x.title,
      detail: x.outcome,
      tone: 'plain',
      claims: x.claims,
      taskId: x.taskId,
      decision: decisionView(x),
    })),
    ...d.tasks
      .filter((t) => TERMINAL_TASK_STATES.includes(t.state))
      .map((t): JournalEntry => {
        const { label, tone } = taskProgress(t.state);
        return {
          ...EMPTY,
          kind: 'task',
          at: t.updatedAt.getTime(),
          title: t.title,
          detail: `${label}. ${(t.error ?? t.submission?.summary ?? '').trim()}`.trim(),
          tone,
          claims: t.claims,
          taskId: t.id,
        };
      }),
    ...d.runs
      .filter((r) => r.endedAt !== null)
      .map((r): JournalEntry => ({
        ...EMPTY,
        kind: 'experiment',
        at: r.endedAt?.getTime() ?? 0,
        title: r.profile,
        detail: `${RUN_STATE_LABELS[r.state]}${r.error === null ? '' : `. ${r.error}`}`,
        tone: r.state === 'DONE' ? 'plain' : 'bad',
        claims: r.claims ?? [],
        runId: r.id,
      })),
    ...d.experiments
      .filter((e) => e.finishedAt !== null)
      .map((e): JournalEntry => ({
        ...EMPTY,
        kind: 'experiment',
        at: e.finishedAt?.getTime() ?? 0,
        title: e.title,
        detail: `${EXPERIMENT_STATUS_LABELS[e.status]}${e.verdict === null ? '' : `, 결과 ${VERDICT_LABELS[e.verdict]}`}${e.conclusion === null ? '' : `. ${e.conclusion}`}`,
        tone: e.status === 'FAILED' ? 'bad' : 'plain',
        claims: e.claims ?? [],
        experimentId: e.id,
      })),
    ...d.passes.flatMap((p): JournalEntry[] => {
      const at = (p.endedAt ?? p.createdAt).getTime();
      const { trace, review } = p;
      const said =
        trace !== null
          ? {
              title: '원고 근거 확인',
              detail: `문장 ${trace.total}개 가운데 문제 ${trace.problems}개, 빠뜨린 내용 ${trace.omissions.length}개`,
            }
          : review !== null
            ? { title: `모의 심사: ${RECOMMENDATION_LABELS[review.recommendation]}`, detail: review.summary }
            : null;
      return p.state !== 'DONE' || said === null ? [] : [{ ...EMPTY, kind: 'paper', at, tone: 'plain', ...said }];
    }),
    ...d.versions.map((v): JournalEntry => ({
      ...EMPTY,
      kind: 'paper',
      at: v.createdAt.getTime(),
      title: `투고본 ${v.no} 확정: ${v.label}`,
      detail: `${v.files.join(', ')} (커밋 ${v.sha.slice(0, 7)})`,
      tone: 'ok',
    })),
    ...d.submissions.flatMap((s): JournalEntry[] => {
      const name = d.venues.get(s.venueId) ?? '';
      const no = d.versions.find((v) => v.id === s.versionId)?.no;
      const sent = {
        ...EMPTY,
        kind: 'paper',
        at: noon(s.on),
        title: `투고: ${name}`,
        detail: `투고본 ${no ?? ''} 제출`,
        tone: 'ok',
      } as const;
      return s.result === null || s.decidedOn === null
        ? [sent]
        : [
            {
              ...sent,
              at: noon(s.decidedOn),
              title: `투고 결과: ${SUBMISSION_RESULT_LABELS[s.result]}`,
              detail: [name, s.note].filter((t) => t !== '').join('. '),
              tone: s.result === 'ACCEPTED' ? 'ok' : 'wait',
            },
            sent,
          ];
    }),
    ...d.audits
      .filter((a) => a.state === 'DONE')
      .map((a): JournalEntry => ({
        ...EMPTY,
        kind: 'audit',
        at: (a.endedAt ?? a.createdAt).getTime(),
        title: a.concerns.length === 0 ? '진행 점검: 조정할 점 없음' : `진행 점검: 조정할 점 ${a.concerns.length}개`,
        detail: a.summary,
        tone: a.concerns.length === 0 ? 'ok' : 'wait',
      })),
    // 작업의 제출 요약은 작업 줄에 이미 있다
    ...d.findings
      .filter((f) => f.sourceKind !== 'TASK')
      .map((f): JournalEntry => ({ ...EMPTY, kind: 'finding', at: f.createdAt.getTime(), title: f.text, detail: '', tone: 'plain' })),
  ].sort((a, b) => b.at - a.at);
}

function summary(d: JournalData, all: readonly JournalEntry[], month: string): MonthSummary {
  const mine = all.filter((e) => monthOf(e.at) === month);
  const inMonth = (at: Date | null) => at !== null && monthOf(at) === month;
  const last = d.marks.filter((m) => monthOf(m.createdAt) <= month).at(-1);
  const before: Record<string, ClaimMark> | undefined = (d.marks.filter((m) => monthOf(m.createdAt) < month).at(-1) ?? d.marks[0])?.marks;
  const count = (kind: JournalEntry['kind']) => mine.filter((e) => e.kind === kind).length;
  const tasks = d.tasks.filter((t) => inMonth(t.updatedAt));
  const ends = [
    ...d.runs.filter((r) => inMonth(r.endedAt)).map((r) => r.state === 'DONE'),
    ...d.experiments.filter((e) => inMonth(e.finishedAt)).map((e) => e.status === 'DONE'),
  ];
  return {
    month,
    claims: last === undefined ? [] : claimChanges(d.snap, before ?? {}, last.marks),
    decisions: count('decision'),
    tasks: {
      verified: tasks.filter((t) => t.state === 'MERGED' || t.state === 'CONCLUDED').length,
      dropped: tasks.filter((t) => ['FAILED', 'ESCALATED', 'CANCELLED'].includes(t.state)).length,
    },
    experiments: { done: ends.filter((ok) => ok).length, failed: ends.filter((ok) => !ok).length },
    papers: d.references.filter((r) => inMonth(r.createdAt)).length,
    findings: count('finding'),
  };
}

/** 한 달 치 일지. `month` 를 주지 않으면 기록이 있는 마지막 달. */
export function journal(d: JournalData, month: string | null, now: Date): JournalView {
  const all = entries(d);
  const months = [...new Set(all.map((e) => monthOf(e.at)))].sort().reverse();
  const shown = month ?? months[0] ?? monthOf(now);
  return { months, summary: summary(d, all, shown), entries: all.filter((e) => monthOf(e.at) === shown) };
}

const line = (s: string) => s.replace(/\s+/g, ' ').trim();
const dayOf = (at: number) => {
  const d = new Date(at);
  return `${d.getMonth() + 1}월 ${d.getDate()}일`;
};

/** 한 쪽짜리 달 요약(Markdown). 면담이나 보고에 쓴다. */
export function monthReport(name: string, view: JournalView): string {
  const s = view.summary;
  const [year, month] = s.month.split('-');
  const pick = (kind: JournalEntry['kind']) => view.entries.filter((e) => e.kind === kind).reverse();
  const section = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : [`## ${title}`, '', ...lines, '']);
  return [
    `# ${line(name)}: ${year}년 ${Number(month)}월 요약`,
    '',
    '플랫폼의 기록에서 만든 요약이다. 숫자와 상태는 서버가 셌다.',
    '',
    `- 검증을 통과한 작업 ${s.tasks.verified}개, 쓰지 않은 작업 ${s.tasks.dropped}개`,
    `- 끝난 실험 ${s.experiments.done}번, 실패하거나 중단한 실험 ${s.experiments.failed}번`,
    `- 결정 ${s.decisions}개, 새 문헌 ${s.papers}편, 새 발견 ${s.findings}개`,
    '',
    ...section(
      '주장의 변화',
      s.claims.map((c) => `- ${c.id} ${line(c.title)}: ${changeText(c)}`),
    ),
    ...section(
      '정한 것',
      pick('decision').flatMap((e) => [
        `- ${dayOf(e.at)} ${line(e.title)}: **${line(e.detail)}**. ${line(e.decision?.reason ?? '')}`,
        ...(e.decision?.alternatives ?? []).map((a) => `  - 고르지 않은 길: ${line(a.text)} (${line(a.why)})`),
      ]),
    ),
    ...section(
      '작업',
      pick('task').map((e) => `- ${dayOf(e.at)} ${line(e.title)}: ${line(e.detail)}`),
    ),
    ...section(
      '실험',
      pick('experiment').map((e) => `- ${dayOf(e.at)} ${line(e.title)}: ${line(e.detail)}`),
    ),
    ...section(
      '점검',
      pick('audit').map((e) => `- ${dayOf(e.at)} ${line(e.detail)}`),
    ),
    ...section(
      '발견',
      pick('finding').map((e) => `- ${dayOf(e.at)} ${line(e.title)}`),
    ),
  ].join('\n');
}
