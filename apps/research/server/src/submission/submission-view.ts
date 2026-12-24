import type { GovernanceEntry } from '../api/harness.ts';
import type { FormReport, StepId, SubmissionBoard, SubmissionView, VenueView } from '../api/submission.ts';
import type { PaperVersionRow, SubmissionRow, VenueFormRow, VenueRow } from '../db/schema.ts';
import { dayOf, daysBetween, schedule } from './schedule.ts';

/** 투고 준비 화면의 계산. 저장한 상태가 아니라 기록과 지금 원고에서 만든다. */

/** 규정을 읽은 지 이만큼 지나면 제출하기 전에 다시 읽는다. */
export const FRESH_MS = 7 * 86_400_000;

export interface BoardFacts {
  readonly venues: readonly VenueRow[];
  /** 최근 것부터. */
  readonly forms: readonly VenueFormRow[];
  readonly submissions: readonly SubmissionRow[];
  readonly versions: readonly PaperVersionRow[];
  /** 원고와 근거에서 확인한 끝난 단계. */
  readonly done: ReadonlySet<StepId>;
  readonly scope: readonly GovernanceEntry[];
  readonly now: Date;
}

/** 낸 뒤 답을 기다리는 중이거나 받아들여져, 더 준비할 것이 없다. */
export function settled(submissions: readonly Pick<SubmissionRow, 'venueId' | 'result'>[], venueId: number): boolean {
  const last = submissions.find((s) => s.venueId === venueId);
  return last !== undefined && last.result !== 'REVISION' && last.result !== 'WITHDRAWN';
}

export function formPassed(form: Pick<VenueFormRow, 'state' | 'checks'> | undefined): boolean {
  return form?.state === 'DONE' && form.checks.every((c) => c.state !== 'bad');
}

/** 점검한 뒤 규정을 다시 읽어 달라졌는가. */
const outdated = (v: VenueRow, f: VenueFormRow) => v.changes.length > 0 && v.checkedAt !== null && v.checkedAt > f.createdAt;

export function latestForm(facts: Pick<BoardFacts, 'forms' | 'versions'>, v: VenueRow): VenueFormRow | undefined {
  return facts.forms.find((f) => f.venueId === v.id && f.versionId === facts.versions[0]?.id);
}

/** 수정 요청을 받고 아직 다시 내지 않았으면 그 투고. */
export function revising(submissions: readonly SubmissionRow[], venueId: number): SubmissionRow | null {
  const last = submissions.find((s) => s.venueId === venueId);
  return last?.result === 'REVISION' ? last : null;
}

/** 이 투고처에 낼 투고본이 있는가. 수정 요청을 받았으면 그 뒤에 새로 확정한 것이라야 한다. */
export function versionReady(facts: Pick<BoardFacts, 'submissions' | 'versions'>, venueId: number): boolean {
  const newest = facts.versions[0];
  return newest !== undefined && newest.id !== revising(facts.submissions, venueId)?.versionId;
}

/** 앞 단계는 투고본을 확정했으면 끝난 것으로 본다(확정은 남은 문제가 없어야 된다). */
export function doneSteps(facts: BoardFacts, v: VenueRow): Set<StepId> {
  const form = latestForm(facts, v);
  const out = new Set<StepId>(versionReady(facts, v.id) ? ['claims', 'draft', 'trace', 'review', 'freeze'] : facts.done);
  if (versionReady(facts, v.id) && form !== undefined && formPassed(form) && !outdated(v, form)) {
    out.add('form');
  }
  if (settled(facts.submissions, v.id)) {
    out.add('form').add('submit');
  }
  return out;
}

const submissionView = (s: SubmissionRow): SubmissionView => ({
  id: s.id,
  versionId: s.versionId,
  on: s.on,
  result: s.result,
  decidedOn: s.decidedOn,
  note: s.note,
  review: s.letter === '' ? null : { reading: s.reading ?? 'DONE' },
});

function venueView(facts: BoardFacts, v: VenueRow): VenueView {
  const today = dayOf(facts.now);
  const form = facts.forms.find((f) => f.venueId === v.id);
  const report: FormReport | null =
    form === undefined
      ? null
      : {
          id: form.id,
          versionId: form.versionId,
          state: form.state,
          at: (form.endedAt ?? form.createdAt).getTime(),
          checks: form.checks,
          outdated: outdated(v, form),
        };
  return {
    id: v.id,
    name: v.name,
    url: v.url,
    notice: v.notice,
    kind: v.kind,
    reading: v.reading,
    checkedAt: v.checkedAt?.getTime() ?? null,
    stale: v.checkedAt !== null && facts.now.getTime() - v.checkedAt.getTime() > FRESH_MS,
    deadline: v.deadline,
    deadlineNote: v.deadlineNote,
    deadlineFixed: v.deadlineFixed,
    daysLeft: v.deadline === null ? null : daysBetween(today, v.deadline),
    rules: v.rules,
    limits: v.limits,
    missing: v.missing,
    changes: v.changes,
    schedule:
      v.deadline === null
        ? []
        : schedule({
            deadline: v.deadline,
            start: revising(facts.submissions, v.id)?.decidedOn ?? dayOf(v.createdAt),
            today,
            done: doneSteps(facts, v),
          }),
    report,
    submissions: facts.submissions.filter((s) => s.venueId === v.id).map(submissionView),
  };
}

export function boardView(facts: BoardFacts): SubmissionBoard {
  return {
    venues: facts.venues.map((v) => venueView(facts, v)),
    versions: facts.versions.map((v) => ({ id: v.id, no: v.no, label: v.label, sha: v.sha, at: v.createdAt.getTime() })),
    trims: facts.scope
      .filter((e) => ['최소 처리', '후속'].includes(e.fields['분류'] ?? '') && /^(진행 전|진행|보류)/.test(e.fields['상태'] ?? '진행 전'))
      .map((e) => ({ id: e.id, title: e.title, class: e.fields['분류'] ?? '' })),
  };
}
