import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { HARNESS_JOB_LABELS } from '../api/harness.ts';
import {
  type AiUseView,
  type FormCheck,
  RULE_TOPIC_LABELS,
  STEP_LABELS,
  type StepId,
  SUBMISSION_RESULTS,
  type SubmissionBoard,
  type SubmissionResult,
  type VenueView,
} from '../api/submission.ts';
import type { PaperVersionRow, SubmissionRow, VenueFormRow, VenueRow } from '../db/schema.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { type HarnessContext, mainSnapshot, runAgent } from '../harness/agent-run.ts';
import { claimStatuses } from '../harness/claim-status.ts';
import { PATHS } from '../harness/governance.ts';
import { refusingHost } from '../harness/harness-tools.ts';
import { atDesk, submittedFiles } from '../paper/desk.ts';
import { isPaperText, type PaperFile, sentencesOf } from '../paper/manuscript.ts';
import { paperPlaces, type PaperService } from '../paper/paper-service.ts';
import type { PaperStore } from '../paper/paper-store.ts';
import { aiUse } from './ai-use.ts';
import { checklist } from './checklist.ts';
import { measure } from './measure.ts';
import { dayOf, daysBetween, dueNotice, isDay } from './schedule.ts';
import { FORM_SYSTEM, formPrompt, lateNotice, VENUE_SYSTEM, venueNote, venuePrompt } from './submission-prompts.ts';
import type { SubmissionStore } from './submission-store.ts';
import type { FormInput, VenueInput } from './submission-tools.ts';
import { boardView, formPassed, FRESH_MS, latestForm, settled, versionReady } from './submission-view.ts';

type SubmitInput = { readonly projectId: number } & ({ readonly venueId: number } | { readonly formId: number });

export interface SubmissionDeps {
  readonly c: HarnessContext;
  readonly store: SubmissionStore;
  readonly paper: PaperService;
  readonly papers: PaperStore;
  readonly notify: (projectId: number, text: string) => void;
  readonly now?: (() => number) | undefined;
}

export interface VenueForm {
  readonly name: string;
  readonly url: string;
  readonly notice: string;
}

const DAY = 86_400_000;
/** 마감이 이만큼 남았을 때부터 규정을 저절로 다시 읽는다. */
const RECHECK_WITHIN = 21;
const NOTICE_MAX = 60_000;

/**
 * 투고 준비: 투고처의 규정을 읽고, 확정한 투고본을 규정에 맞춰 보고, 낼 파일을 묶는다. 제출은 사람이 한다. 플랫폼은 냈다는 기록만 받는다.
 */
export class SubmissionService {
  readonly #d: SubmissionDeps;
  #closing = false;

  constructor(deps: SubmissionDeps) {
    this.#d = deps;
    deps.c.queue.handle('H_SUBMIT', (job, ctx) => deps.c.gate.run(ctx, false, () => this.#run(job, ctx)));
  }

  #now(): Date {
    return new Date(this.#d.now?.() ?? Date.now());
  }

  close(): void {
    this.#closing = true;
  }

  // ── 보기

  async board(projectId: number): Promise<SubmissionBoard> {
    const { c, store, papers, paper } = this.#d;
    const venues = store.venues(projectId);
    const { root } = c.projects.requireFolder(projectId);
    const snap = await mainSnapshot(c, root);
    const versions = papers.versions(projectId);
    const submissions = store.submissions(projectId);
    return boardView({
      venues,
      forms: store.forms(projectId),
      submissions,
      versions,
      // 원고를 문장마다 보는 것은 일정이 쓸 때만 한다
      done: venues.some((v) => v.deadline !== null && !versionReady({ submissions, versions }, v.id))
        ? await this.#progress(projectId, paper, snap)
        : new Set(),
      scope: snap.scope,
      now: this.#now(),
    });
  }

  async #progress(projectId: number, paper: PaperService, snap: Awaited<ReturnType<typeof mainSnapshot>>): Promise<Set<StepId>> {
    const { store } = this.#d.c;
    const claims = claimStatuses(snap, store.verifiedDigests(projectId), []);
    const v = await paper.view(projectId);
    const { counts } = v;
    const out = new Set<StepId>();
    if (claims.length > 0 && claims.every((x) => x.support.verified + x.refute.verified > 0)) {
      out.add('claims');
    }
    if (v.sentences.length > 0) {
      out.add('draft');
      if (counts.PROBLEM + counts.STALE + counts.UNVERIFIED + counts.UNCHECKED === 0) {
        out.add('trace');
      }
      if (v.review?.current === true && v.review.result?.points.every((p) => p.severity === 'minor') === true) {
        out.add('review');
      }
    }
    return out;
  }

  /** 다음 할 일을 정하는 쪽에 주는 일정 몇 줄. 투고처가 없으면 빈 글. */
  async note(projectId: number): Promise<string> {
    if (this.#d.store.venues(projectId).every((v) => v.deadline === null)) {
      return '';
    }
    const b = await this.board(projectId);
    return venueNote(b.venues, b.trims);
  }

  /** 통합 화면에 보일 마감 알림과, 사람이 낼 차례인 투고처. 원고를 읽지 않는다(자주 부른다). */
  shell(projectId: number): {
    /** `days` 는 며칠 전 알림인가, `left` 는 실제로 남은 날. */
    readonly due: readonly { readonly venue: VenueRow; readonly days: number; readonly left: number }[];
    readonly ready: readonly { readonly venue: VenueRow; readonly form: VenueFormRow }[];
  } {
    const { store, papers } = this.#d;
    const venues = store.venues(projectId);
    if (venues.length === 0) {
      return { due: [], ready: [] };
    }
    const today = dayOf(this.#now());
    const facts = { forms: store.forms(projectId), versions: papers.versions(projectId) };
    const sent = store.submissions(projectId);
    const open = venues.filter((v) => !settled(sent, v.id) && (v.deadline === null || daysBetween(today, v.deadline) >= 0));
    return {
      due: open.flatMap((venue) => {
        const days = venue.deadline === null ? null : dueNotice(venue.deadline, today);
        return venue.deadline === null || days === null ? [] : [{ venue, days, left: daysBetween(today, venue.deadline) }];
      }),
      ready: open.flatMap((venue) => {
        const form = latestForm(facts, venue);
        const last = sent.find((s) => s.venueId === venue.id);
        // 수정 요청을 받은 투고본을 그대로 다시 내라고 하지 않는다
        return form === undefined || !formPassed(form) || last?.versionId === form.versionId ? [] : [{ venue, form }];
      }),
    };
  }

  // ── 투고처

  venue(projectId: number, id: number): VenueRow {
    const row = this.#d.store.venue(id);
    if (row === null || row.projectId !== projectId) {
      throw new NotFoundError('이 프로젝트의 투고처가 아닙니다.');
    }
    return row;
  }

  add(projectId: number, input: VenueForm): void {
    const { name, url, notice } = clean(input);
    this.#read(this.#d.store.addVenue(projectId, { name, url, notice }, this.#now()));
  }

  /** 이름, 주소, 공고, 마감일을 고친다. 마감일을 비우면 공고에서 읽은 것을 다시 쓴다. */
  update(projectId: number, id: number, patch: Partial<VenueForm> & { readonly deadline?: string | null }): void {
    const row = this.venue(projectId, id);
    const next = clean({ name: patch.name ?? row.name, url: patch.url ?? row.url, notice: patch.notice ?? row.notice });
    const { deadline } = patch;
    if (typeof deadline === 'string' && !isDay(deadline)) {
      throw new InputError('마감일은 2027-03-01처럼 적어 주세요.');
    }
    const source = next.url !== row.url || next.notice !== row.notice;
    this.#d.store.updateVenue(row, {
      ...next,
      ...(deadline === undefined ? {} : { deadline, deadlineFixed: deadline !== null, lateTold: [] }),
    });
    if (source || (deadline === null && row.deadlineFixed)) {
      this.read(projectId, id);
    }
  }

  remove(projectId: number, id: number): void {
    const row = this.venue(projectId, id);
    if (this.#d.store.submissions(projectId).some((s) => s.venueId === id)) {
      throw new ConflictError('투고 기록이 있는 투고처는 삭제할 수 없습니다.');
    }
    this.#d.store.removeVenue(row);
  }

  /** 규정을 다시 읽는다. */
  read(projectId: number, id: number): void {
    const row = this.venue(projectId, id);
    if (this.#busy(projectId, (i) => 'venueId' in i && i.venueId === id)) {
      throw new ConflictError('이미 이 투고처의 규정을 읽고 있습니다.');
    }
    this.#d.store.updateVenue(row, { reading: 'RUNNING', triedAt: this.#now() });
    this.#read(row);
  }

  // ── 양식 점검

  check(projectId: number, venueId: number, versionId: number): void {
    const row = this.venue(projectId, venueId);
    if (row.checkedAt === null) {
      throw new InputError('투고처의 규정을 먼저 읽어야 양식을 점검할 수 있습니다.');
    }
    const version = this.#version(projectId, versionId);
    if (this.#d.store.forms(projectId).some((f) => f.venueId === venueId && f.state === 'RUNNING')) {
      throw new ConflictError('이미 양식을 점검하고 있습니다.');
    }
    this.#submitForm(this.#d.store.addForm(projectId, venueId, version.id, this.#now()), row.name);
  }

  #version(projectId: number, id: number): PaperVersionRow {
    const row = this.#d.papers.versions(projectId).find((v) => v.id === id);
    if (row === undefined) {
      throw new NotFoundError('확정한 투고본이 아닙니다.');
    }
    return row;
  }

  // ── 낸 기록

  /** 사람이 냈다고 적는다. 같은 원고가 다른 곳에서 심사 중이면 알고 있다고 답해야 받는다. */
  submitted(projectId: number, venueId: number, input: { readonly versionId: number; readonly on: string; readonly known: boolean }): void {
    const { store } = this.#d;
    const row = this.venue(projectId, venueId);
    const version = this.#version(projectId, input.versionId);
    const pending = store.pending(projectId);
    if (pending.some((s) => s.venueId === venueId)) {
      throw new ConflictError('이 투고처의 결과를 아직 기다리고 있습니다.');
    }
    if (!isDay(input.on) || input.on > dayOf(this.#now())) {
      throw new InputError('제출한 날을 오늘까지의 날짜로 적어 주세요.');
    }
    const others = pending.map((s) => store.venue(s.venueId)?.name ?? '').filter((n) => n !== '');
    if (others.length > 0 && !input.known) {
      throw new ConflictError(`${others.join(', ')}에서 심사 중입니다. 같은 원고를 여러 곳에 내는 것은 대부분 금지되어 있습니다.`);
    }
    store.addSubmission(projectId, { venueId, versionId: version.id, on: input.on }, this.#now());
    this.#d.c.projects.setStage(projectId, 'SUBMISSION');
    this.#d.c.store.addMessage(projectId, 'system', `연구자가 투고본 ${version.no}「${version.label}」을 ${row.name}에 제출했습니다.`);
  }

  submission(projectId: number, id: number): SubmissionRow {
    const row = this.#d.store.submissions(projectId).find((s) => s.id === id);
    if (row === undefined) {
      throw new NotFoundError('이 프로젝트의 투고 기록이 아닙니다.');
    }
    return row;
  }

  /** 받은 결과를 적는다. 수정 기한을 주면 이 투고처의 마감일이 된다. */
  decided(
    projectId: number,
    id: number,
    input: { readonly result: string | null; readonly on: string; readonly note: string; readonly dueOn?: string | undefined },
  ): void {
    const row = this.submission(projectId, id);
    const result = input.result as SubmissionResult | null;
    if (result !== null && !SUBMISSION_RESULTS.includes(result)) {
      throw new InputError('결과를 선택해 주세요.');
    }
    if (result !== null && (!isDay(input.on) || input.on < row.on || input.on > dayOf(this.#now()))) {
      throw new InputError('결과를 받은 날을 제출한 날부터 오늘 사이의 날짜로 적어 주세요.');
    }
    const due = result === 'REVISION' ? (input.dueOn ?? '') : '';
    if (due !== '' && (!isDay(due) || due < input.on)) {
      throw new InputError('수정 기한을 결과를 받은 날 뒤의 날짜로 적어 주세요.');
    }
    this.#d.store.updateSubmission(row, {
      result,
      decidedOn: result === null ? null : input.on,
      note: input.note.trim().slice(0, 1000),
    });
    if (due !== '') {
      this.#d.store.updateVenue(this.venue(projectId, row.venueId), { deadline: due, deadlineFixed: true, lateTold: [] });
    }
  }

  removeSubmission(projectId: number, id: number): void {
    this.#d.store.removeSubmission(this.submission(projectId, id));
  }

  // ── 제출 파일

  /** 투고본의 파일을 zip 하나로. 연구 저장소의 그 커밋에서 꺼낸다. */
  async bundle(projectId: number, no: number): Promise<{ readonly name: string; readonly bytes: Uint8Array }> {
    const { c, papers } = this.#d;
    const version = papers.versions(projectId).find((v) => v.no === no);
    if (version === undefined) {
      throw new NotFoundError('확정한 투고본이 아닙니다.');
    }
    const { root } = c.projects.requireFolder(projectId);
    const places = paperPlaces(await c.git.show(root, version.sha, PATHS));
    const files = await submittedFiles(c.git, root, version.sha, places);
    if (files.length === 0) {
      throw new InputError('투고본의 파일을 연구 저장소에서 찾지 못했습니다.');
    }
    const dir = join(c.home, 'worktrees', `p${projectId}`);
    mkdirSync(dir, { recursive: true });
    const out = join(dir, `bundle-${version.id}-${crypto.randomUUID()}.zip`);
    try {
      await c.git.archive(root, version.sha, files, out);
      return { name: `${c.projects.get(projectId).name}-${version.label}`, bytes: readFileSync(out) };
    } finally {
      rmSync(out, { force: true });
    }
  }

  async checklist(projectId: number, venueId: number): Promise<{ readonly name: string; readonly text: string }> {
    this.venue(projectId, venueId);
    const [board, ai] = await Promise.all([this.board(projectId), this.aiUse(projectId)]);
    const venue = board.venues.find((v) => v.id === venueId) as VenueView;
    const version = board.versions.find((v) => v.id === (venue.report?.versionId ?? board.versions[0]?.id)) ?? null;
    return { name: venue.name, text: checklist({ venue, version, ai }) };
  }

  // ── AI 활용

  /** 마지막 투고본(없으면 지금 원고)의 문장 가운데 에이전트가 쓴 것. 병합한 작업의 커밋에서 센다. */
  async aiUse(projectId: number): Promise<AiUseView> {
    const { c, papers, paper, store } = this.#d;
    const { root } = c.projects.requireFolder(projectId);
    const version = papers.versions(projectId)[0];
    const files =
      version === undefined
        ? (await paper.manuscript(projectId)).files
        : await Promise.all(version.files.map(async (path) => ({ path, text: (await c.git.show(root, version.sha, path)) ?? '' })));
    return aiUse({
      versionNo: version?.no ?? null,
      uses: store.uses(projectId),
      sentences: files.flatMap(sentencesOf),
      byAgent: await this.#agentSentences(projectId, root, files),
    });
  }

  /** 에이전트의 작업이 더한 문장의 지문. 사람이 그 뒤에 고친 문장은 지문이 달라져 빠진다. */
  async #agentSentences(projectId: number, root: string, files: readonly PaperFile[]): Promise<Set<string>> {
    const { c } = this.#d;
    const paths = new Set(files.map((f) => f.path));
    const digests = async (rev: string, path: string) =>
      sentencesOf({ path, text: (await c.git.show(root, rev, path)) ?? '' }).map((s) => s.digest);
    const out = new Set<string>();
    for (const t of c.store.tasks(projectId, 10_000).filter((x) => x.state === 'MERGED')) {
      if (t.baseSha === null || t.headSha === null) {
        continue;
      }
      const [base, head] = [t.baseSha, t.headSha];
      const changed = await c.git.namesBetween(root, base, head).catch(() => []);
      for (const path of changed.filter((p) => paths.has(p) && isPaperText(p))) {
        const before = new Set(await digests(base, path));
        for (const d of (await digests(head, path)).filter((x) => !before.has(x))) {
          out.add(d);
        }
      }
    }
    return out;
  }

  // ── 흐름

  /** 자동 진행 중인 연구: 마감이 가까우면 규정을 다시 읽고, 새 투고본의 양식을 점검하고, 늦은 단계를 한 번 알린다. */
  async tick(): Promise<void> {
    for (const id of this.#d.c.store.autoProjects()) {
      await this.#tick(id).catch((e: unknown) => log.warn(`연구 ${id} 의 투고 일정을 보지 못했습니다: ${(e as Error).message}`));
    }
  }

  async #tick(projectId: number): Promise<void> {
    const { store, papers } = this.#d;
    const rows = store.venues(projectId);
    if (rows.length === 0) {
      return;
    }
    const now = this.#now();
    const today = dayOf(now);
    const sent = store.submissions(projectId);
    const open = rows.filter((v) => !settled(sent, v.id) && (v.deadline === null || daysBetween(today, v.deadline) >= 0));
    const facts = { forms: store.forms(projectId), versions: papers.versions(projectId) };
    for (const v of open) {
      const near = v.deadline !== null && daysBetween(today, v.deadline) <= RECHECK_WITHIN;
      const old = v.checkedAt === null || now.getTime() - v.checkedAt.getTime() > FRESH_MS;
      const version = facts.versions[0];
      if (v.reading !== 'RUNNING' && now.getTime() - v.triedAt.getTime() > DAY && old && near) {
        this.read(projectId, v.id);
      } else if (v.reading !== 'RUNNING' && v.checkedAt !== null && version !== undefined && latestForm(facts, v) === undefined) {
        this.check(projectId, v.id, version.id);
      }
    }
    if (!open.some((v) => v.deadline !== null)) {
      return;
    }
    const board = await this.board(projectId);
    for (const v of open) {
      const view = board.venues.find((x) => x.id === v.id);
      // 제출은 사람이 한다. 늦어도 에이전트가 할 일이 없다
      const late = (view?.schedule ?? []).filter((s) => s.late && s.id !== 'submit' && !v.lateTold.includes(s.id)).map((s) => s.id);
      if (view !== undefined && late.length > 0) {
        store.updateVenue(v, { lateTold: [...v.lateTold, ...late] });
        this.#d.notify(
          projectId,
          lateNotice(
            view,
            late.map((s) => STEP_LABELS[s]),
          ),
        );
      }
    }
  }

  #busy(projectId: number, is: (input: SubmitInput) => boolean): boolean {
    return this.#d.c.jobStore
      .list({ scope: String(projectId), kinds: ['H_SUBMIT'], statuses: ['QUEUED', 'RUNNING'] })
      .some((j) => is(j.input as SubmitInput));
  }

  /** 앞 프로세스에서 끊겼거나 연구를 닫아 멈춘 것을 다시 한다. */
  recover(projectId: number): void {
    const { store } = this.#d;
    for (const v of store.venues(projectId).filter((x) => x.reading === 'RUNNING')) {
      if (!this.#busy(projectId, (i) => 'venueId' in i && i.venueId === v.id)) {
        this.#read(v);
      }
    }
    for (const f of store.forms(projectId).filter((x) => x.state === 'RUNNING')) {
      if (!this.#busy(projectId, (i) => 'formId' in i && i.formId === f.id)) {
        this.#submitForm(f, store.venue(f.venueId)?.name ?? '');
      }
    }
  }

  #read(v: VenueRow): void {
    this.#submit({ projectId: v.projectId, venueId: v.id }, `${v.name} 규정 읽기`);
  }
  #submitForm(f: VenueFormRow, name: string): void {
    this.#submit({ projectId: f.projectId, formId: f.id }, `${name} 양식 점검`);
  }
  #submit(input: SubmitInput, title: string): void {
    this.#d.c.queue.submit('H_SUBMIT', String(input.projectId), `${HARNESS_JOB_LABELS.H_SUBMIT}: ${title}`, input);
  }

  async #run(job: Job, ctx: JobContext): Promise<{ text: string } | null> {
    const input = job.input as SubmitInput;
    const { store, c } = this.#d;
    const v = 'venueId' in input ? store.venue(input.venueId) : null;
    const form = 'formId' in input ? store.form(input.formId) : null;
    // 줄을 서는 사이에 투고처를 삭제했다
    if (v?.reading !== 'RUNNING' && form?.state !== 'RUNNING') {
      return null;
    }
    try {
      return { text: v !== null ? await this.#readVenue(v, ctx) : form !== null ? await this.#checkForm(form, ctx) : '' };
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submit(input, job.title.replace(`${HARNESS_JOB_LABELS.H_SUBMIT}: `, ''));
      } else if (!this.#closing && !c.projects.isClosed(input.projectId)) {
        if (v !== null) {
          store.updateVenue(v, { reading: 'FAILED' });
        } else if (form !== null) {
          store.finishForm(form, 'FAILED', form.checks, this.#now());
        }
      }
      throw e;
    }
  }

  /** 빈 폴더에서 웹만 읽는다. 바깥 문서를 읽는 세션이라 연구의 자료와 기록을 주지 않는다. */
  async #readVenue(row: VenueRow, ctx: JobContext): Promise<string> {
    const { c, store } = this.#d;
    const desk = join(c.home, 'worktrees', `p${row.projectId}`, `venue-${row.id}`);
    rmSync(desk, { recursive: true, force: true });
    mkdirSync(desk, { recursive: true });
    let filed: VenueInput | null = null;
    try {
      await runAgent(c, ctx, {
        role: 'reviewer',
        tools: ['file_venue'],
        web: true,
        projectId: row.projectId,
        cwd: desk,
        prompt: venuePrompt(row, dayOf(this.#now())),
        appendSystemPrompt: VENUE_SYSTEM,
        host: {
          ...refusingHost('규정을 읽는 데에는 쓸 수 없는 도구입니다.'),
          fileVenue: (input) => {
            const problem = venueProblem(row, input);
            if (problem !== null) {
              throw new InputError(problem);
            }
            filed = input;
            return '받았습니다. 이제 끝내면 됩니다.';
          },
        },
        session: null,
        allowProtected: false,
      });
    } finally {
      rmSync(desk, { recursive: true, force: true });
    }
    const got = filed as VenueInput | null;
    if (got === null) {
      throw new Error('투고처의 규정(file_venue)을 정리하지 않고 끝났습니다.');
    }
    // 읽는 사이에 사람이 마감일을 고쳤을 수 있다
    const now = store.venue(row.id);
    if (now === null) {
      return '투고처를 삭제했습니다.';
    }
    const moved = row.checkedAt !== null && got.deadline !== row.deadline;
    const said = moved ? [`마감: ${row.deadline ?? '없음'}에서 ${got.deadline ?? '없음'}`] : [];
    store.updateVenue(now, {
      reading: 'DONE',
      checkedAt: this.#now(),
      kind: got.kind ?? now.kind,
      ...(now.deadlineFixed ? {} : { deadline: got.deadline, ...(got.deadline === now.deadline ? {} : { lateTold: [] }) }),
      deadlineNote: got.deadlineNote,
      rules: got.rules,
      limits: got.limits,
      missing: got.missing,
      changes: row.checkedAt === null ? [] : [...said, ...got.changes],
    });
    if (row.checkedAt !== null && said.length + got.changes.length > 0) {
      this.#d.notify(
        row.projectId,
        `투고처 「${row.name}」의 규정이 바뀌었습니다.\n${[...said, ...got.changes].map((x) => `- ${x}`).join('\n')}`,
      );
    }
    return `마감 ${got.deadline ?? '확인하지 못함'}, 규정 ${got.rules.length}개`;
  }

  async #checkForm(form: VenueFormRow, ctx: JobContext): Promise<string> {
    const { c, store, papers } = this.#d;
    const { projectId } = form;
    const { root } = c.projects.requireFolder(projectId);
    const v = this.venue(projectId, form.venueId);
    const version = this.#version(projectId, form.versionId);
    const places = paperPlaces(await c.git.show(root, version.sha, PATHS));
    const checks = await atDesk(c, { projectId, root, name: `form-${form.id}`, sha: version.sha, places }, async (desk, files) => {
      const bytes = (re: RegExp) =>
        files.filter((f) => re.test(f)).map((path) => ({ path, bytes: new Uint8Array(readFileSync(join(desk, path))) }));
      const texts = files.filter(isPaperText).map((path) => ({ path, text: readFileSync(join(desk, path), 'utf8') }));
      const measured = measure({ texts, pdfs: bytes(/\.pdf$/i), images: bytes(/\.(png|jpe?g)$/i) }, v.limits);
      let filed: FormInput | null = null;
      await runAgent(c, ctx, {
        role: 'reviewer',
        tools: ['file_form'],
        projectId,
        cwd: desk,
        prompt: formPrompt({ venue: v, files, figures: files.filter((f) => /\.(png|jpe?g|svg|pdf)$/i.test(f)), measured }),
        appendSystemPrompt: FORM_SYSTEM,
        host: {
          ...refusingHost('양식 점검에는 쓸 수 없는 도구입니다.'),
          fileForm: (input) => {
            const left = v.rules.flatMap((_, i) => (input.rules.some((r) => r.n === i + 1) ? [] : [i + 1]));
            if (left.length > 0) {
              throw new InputError(`답하지 않은 규정이 있습니다: ${left.join(', ')}`);
            }
            filed = input;
            return '받았습니다. 이제 끝내면 됩니다.';
          },
        },
        session: null,
        allowProtected: false,
      });
      const got = filed as FormInput | null;
      if (got === null) {
        throw new Error('양식 점검이 의견(file_form) 없이 끝났습니다.');
      }
      return [...measured, ...agentChecks(v, got)];
    });
    store.finishForm(form, 'DONE', checks, this.#now());
    const bad = checks.filter((x) => x.state === 'bad');
    if (bad.length > 0) {
      this.#d.notify(
        projectId,
        `투고본 ${papers.versions(projectId).find((x) => x.id === form.versionId)?.no ?? ''}의 양식 점검: 「${v.name}」의 규정에 맞지 않는 것 ${bad.length}개.\n${bad.map((x) => `- ${x.label}: ${x.note}`).join('\n')}\n원고를 고치면 투고본을 다시 확정해야 합니다.`,
      );
    }
    return bad.length === 0 ? '규정에 맞지 않는 것이 없습니다.' : `규정에 맞지 않는 것 ${bad.length}개`;
  }
}

function agentChecks(v: VenueRow, input: FormInput): FormCheck[] {
  const state = { ok: 'ok', bad: 'bad', unknown: 'warn' } as const;
  return [
    ...input.rules.flatMap((r): FormCheck[] => {
      const rule = v.rules[r.n - 1];
      return rule === undefined
        ? []
        : [{ by: 'agent', state: state[r.verdict], label: `${RULE_TOPIC_LABELS[rule.topic]}: ${rule.text}`, note: r.note }];
    }),
    ...input.figures.map((f): FormCheck => ({ by: 'agent', state: 'warn', label: `그림: ${f.path}`, note: f.problem })),
  ];
}

const flat = (t: string) => t.replace(/\s+/g, '');

/** 붙여 넣은 공고에서 읽었다는 문장은 그 공고에 있어야 한다. */
function venueProblem(v: VenueRow, input: VenueInput): string | null {
  const notice = flat(v.notice);
  const wrong = input.rules.flatMap((r, i) =>
    r.url === ''
      ? notice.includes(flat(r.quote))
        ? []
        : [`${i + 1}번 규정의 원문이 붙여 넣은 공고에 없습니다. 웹에서 읽었으면 url을 적고, 아니면 원문을 그대로 옮기세요.`]
      : /^https?:\/\//i.test(r.url)
        ? []
        : [`${i + 1}번 규정의 url이 웹 주소가 아닙니다.`],
  );
  if (input.deadline !== null && !isDay(input.deadline)) {
    wrong.push('deadline이 없는 날짜입니다.');
  }
  return wrong.length === 0 ? null : wrong.join('\n');
}

function clean(input: VenueForm): VenueForm {
  const out = { name: input.name.trim().slice(0, 120), url: input.url.trim(), notice: input.notice.trim() };
  if (out.name === '') {
    throw new InputError('투고처의 이름을 적어 주세요.');
  }
  if (out.url === '' && out.notice === '') {
    throw new InputError('공고 주소를 적거나 공고의 내용을 붙여 넣어 주세요.');
  }
  if (out.url !== '' && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(out.url)) {
    throw new InputError('공고 주소는 https://로 시작하는 웹 주소로 적어 주세요.');
  }
  if (out.notice.length > NOTICE_MAX) {
    throw new InputError(`공고는 ${NOTICE_MAX.toLocaleString('en-US')}자까지 붙여 넣을 수 있습니다. 필요한 부분만 넣어 주세요.`);
  }
  return out;
}
