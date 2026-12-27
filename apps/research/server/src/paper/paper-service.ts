import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { HARNESS_JOB_LABELS } from '../api/harness.ts';
import type { Omission, PaperVersionView, PaperView, PassKind, ReviewResult, TraceResult } from '../api/paper.ts';
import type { PaperCheckRow, PaperPassRow, ReferenceRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import { agentGuide, type HarnessContext, mainSnapshot, runAgent } from '../harness/agent-run.ts';
import { PATHS } from '../harness/governance.ts';
import { type HarnessToolHost, refusingHost } from '../harness/harness-tools.ts';
import { atMain } from '../harness/main-tree.ts';
import { systemPrompt } from '../harness/prompts.ts';
import type { GovernanceSnapshot } from '../harness/snapshot.ts';
import { atDesk } from './desk.ts';
import { claimNumbers, isPaperText, manuscriptDigest, type PaperFile, type Sentence, sentencesOf, withoutNotes } from './manuscript.ts';
import { omissionsPrompt, REVIEW_SYSTEM, reviewPrompt, traceNotice, tracePrompt } from './paper-prompts.ts';
import { answerProblem, toCheck } from './paper-rules.ts';
import type { PaperStore } from './paper-store.ts';
import { acceptBasis, evidenceKey, paperView, sentenceViews } from './paper-view.ts';

interface PaperInput {
  readonly projectId: number;
  readonly passId: number;
}

/** 연구 저장소 main 의 원고. */
export interface Manuscript {
  readonly sha: string;
  readonly places: readonly string[];
  readonly files: readonly PaperFile[];
  readonly digest: string;
  readonly sentences: readonly Sentence[];
  /** 원고로 보지 않은 절(참고문헌 뒤의 작업 메모). */
  readonly leftOut: readonly string[];
}

export interface PaperDeps {
  readonly c: HarnessContext;
  readonly store: PaperStore;
  readonly references: (projectId: number) => readonly ReferenceRow[];
  /** 다음 할 일을 정하는 쪽에 알린다. */
  readonly notify: (projectId: number, text: string) => void;
  readonly now?: (() => number) | undefined;
}

const MAIN = 'origin/main';
/** 한 번에 보는 문장 수. 많이 주면 뒤의 문장을 대충 본다. */
const BATCH = 30;
const BEFORE = 3;
const DAY = 86_400_000;
const REVIEW_EVERY = 7 * DAY;

/** 되짚어 볼 지난 점검의 수. 한 번 놓친 것도 다음 점검에서 다시 묻는다. */
const LOOK_BACK = 3;

/** 최근 점검이 찾은 「빠뜨린 내용」 가운데 그 뒤로 내린 적이 없는 것. traces 는 새것부터. */
function openOmissions(traces: readonly TraceResult[]): Omission[] {
  const open = new Map<string, Omission>();
  for (const t of traces.slice(0, LOOK_BACK).reverse()) {
    for (const s of t.settled ?? []) {
      open.delete(s.what);
    }
    for (const o of t.omissions) {
      open.set(o.what, o);
    }
  }
  return [...open.values()];
}

/** 점검할 문장과 원고에서의 자리. */
interface Target {
  readonly s: Sentence;
  readonly at: number;
}

/**
 * 이번 점검에서 문제로 정한 문장과 수치를 둘 이상 함께 쓰는데 이번에는 보지 않은 문장.
 * 요약과 결론에 같은 결과를 적으면 한쪽만 문제로 남으므로, 전에 통과한 쪽도 다시 본다.
 */
function twinsOf(sentences: readonly Sentence[], checks: readonly PaperCheckRow[], passId: number): Target[] {
  const by = new Map(checks.map((c) => [c.digest, c]));
  const bad = sentences
    .filter((s) => by.get(s.digest)?.passId === passId && by.get(s.digest)?.ok === false)
    .map((s) => new Set(claimNumbers(s.text)));
  const seen = new Set<string>();
  return sentences.flatMap((s, at) => {
    const c = by.get(s.digest);
    if (c === undefined || c.passId === passId || seen.has(s.digest)) {
      return [];
    }
    const mine = claimNumbers(s.text);
    if (!bad.some((b) => mine.filter((n) => b.has(n)).length >= 2)) {
      return [];
    }
    seen.add(s.digest);
    return [{ s, at }];
  });
}

/**
 * 원고 점검: 문장마다 근거를 잇고(trace), 투고본만 읽는 심사자에게 읽힌다(review). 둘 다 원고를 쓴 쪽과 다른 새 세션이고 파일을 고치지
 * 못한다. 근거가 없는 문장이 남아 있으면 투고본으로 확정하지 못한다. 확정은 사람만 한다.
 */
export class PaperService {
  readonly #d: PaperDeps;
  readonly #cache = new Map<number, Manuscript>();
  #closing = false;

  constructor(deps: PaperDeps) {
    this.#d = deps;
    deps.c.queue.handle('H_PAPER', (job, ctx) => deps.c.gate.run(ctx, false, () => this.#run(job, ctx)));
  }

  #now(): Date {
    return new Date(this.#d.now?.() ?? Date.now());
  }

  close(): void {
    this.#closing = true;
  }

  /** main 의 원고를 읽는다. 커밋이 그대로면 다시 읽지 않는다. */
  async manuscript(projectId: number): Promise<Manuscript> {
    const { root } = this.#d.c.projects.requireFolder(projectId);
    const { git } = this.#d.c;
    const sha = await git.resolve(root, MAIN);
    const had = this.#cache.get(projectId);
    if (had !== undefined && had.sha === sha) {
      return had;
    }
    const places = sha === null ? [] : paperPlaces(await git.show(root, sha, PATHS));
    const names = sha === null || places.length === 0 ? [] : (await git.listFiles(root, sha, places)).filter(isPaperText).sort();
    const files = await Promise.all(names.map(async (path) => ({ path, text: (await git.show(root, sha ?? MAIN, path)) ?? '' })));
    const read = {
      sha: sha ?? '',
      places,
      files,
      digest: manuscriptDigest(files),
      sentences: files.flatMap(sentencesOf),
      leftOut: files.flatMap((f) => withoutNotes(f).leftOut),
    };
    this.#cache.set(projectId, read);
    return read;
  }

  async #facts(projectId: number, m: Manuscript) {
    const { c, store } = this.#d;
    const { root } = c.projects.requireFolder(projectId);
    const snap = await mainSnapshot(c, root);
    const facts = {
      places: m.places,
      files: m.files.map((f) => f.path),
      digest: m.digest,
      sentences: m.sentences,
      leftOut: m.leftOut,
      evidence: snap.evidence,
      verified: c.store.verifiedDigests(projectId),
      references: new Map(this.#d.references(projectId).map((r) => [r.id, r.title])),
      checks: store.checks(projectId),
      accepts: store.accepts(projectId),
      traces: store.passes(projectId, 'trace', 1),
      reviews: store.passes(projectId, 'review'),
      versions: store.versions(projectId),
    };
    return { facts, snap, root };
  }

  async view(projectId: number): Promise<PaperView> {
    return paperView((await this.#facts(projectId, await this.manuscript(projectId))).facts);
  }

  // ── 사람의 조작

  async start(projectId: number, kind: PassKind): Promise<void> {
    const { c, store } = this.#d;
    const { root } = c.projects.requireFolder(projectId);
    await c.git.fetchMain(root).catch((e: unknown) => log.warn(`연구 ${projectId} 의 main 을 받지 못했습니다: ${(e as Error).message}`));
    const m = await this.manuscript(projectId);
    if (m.sentences.length === 0) {
      throw new InputError(
        m.places.length === 0
          ? '원고를 두는 자리가 정해지지 않았습니다. governance/paths.json의 paper에 원고 폴더를 적어 주세요.'
          : `원고가 아직 없습니다. ${m.places.join(', ')}에 Markdown이나 LaTeX 원고가 병합되면 점검할 수 있습니다.`,
      );
    }
    if (store.running(projectId).some((p) => p.kind === kind)) {
      throw new ConflictError(kind === 'trace' ? '이미 문장과 근거를 확인하고 있습니다.' : '이미 모의 심사를 하고 있습니다.');
    }
    this.#submit(store.addPass(projectId, kind, m, this.#now()));
  }

  /** 문장이나 빠진 근거를 이유와 함께 넘긴다. `reason` 이 null 이면 되돌린다. */
  async accept(projectId: number, key: string, reason: string | null): Promise<void> {
    const { facts } = await this.#facts(projectId, await this.manuscript(projectId));
    const sentence = sentenceViews(facts).find((s) => s.digest === key);
    const evidence = facts.evidence.find((e) => evidenceKey(e.id) === key);
    if (sentence === undefined && evidence === undefined) {
      throw new InputError('지금 원고에 없는 문장입니다. 화면을 새로 고쳐 주세요.');
    }
    if (reason !== null && reason.trim() === '') {
      throw new InputError('직접 확인한 이유를 적어 주세요.');
    }
    const ids = evidence === undefined ? (sentence?.evidence ?? []) : [evidence.id];
    this.#d.store.accept(projectId, key, reason?.trim() ?? null, acceptBasis(ids, facts.evidence), this.#now());
  }

  /** 투고본으로 확정한다. 막는 것이 하나라도 있으면 확정하지 못한다. `digest` 는 사람이 본 원고다. */
  async freeze(projectId: number, input: { readonly label: string; readonly digest: string }): Promise<PaperVersionView> {
    const m = await this.manuscript(projectId);
    const view = paperView((await this.#facts(projectId, m)).facts);
    if (input.digest !== m.digest) {
      throw new ConflictError('확인하는 사이에 원고가 바뀌었습니다. 바뀐 원고를 보고 다시 확정해 주세요.');
    }
    if (view.blockers.length > 0) {
      throw new InputError(`아직 투고본으로 확정할 수 없습니다. ${view.blockers.join(' ')}`);
    }
    if (input.label.trim() === '') {
      throw new InputError('투고본의 이름을 적어 주세요.');
    }
    const row = this.#d.store.addVersion(
      projectId,
      { label: input.label.trim().slice(0, 80), sha: m.sha, digest: m.digest, files: m.files.map((f) => f.path) },
      this.#now(),
    );
    this.#d.c.store.addMessage(projectId, 'system', `연구자가 투고본 ${row.no}「${row.label}」을 확정했습니다.`);
    return { ...row, at: row.createdAt.getTime(), current: true };
  }

  // ── 흐름

  /** 자동 진행 중인 연구: 원고가 바뀌면 점검하고, 남은 문제가 없으면 모의 심사를 한다. */
  async tick(): Promise<void> {
    for (const id of this.#d.c.store.autoProjects()) {
      const kind = await this.#due(id).catch((e: unknown) => {
        log.warn(`연구 ${id} 의 원고를 보지 못했습니다: ${(e as Error).message}`);
        return null;
      });
      if (kind !== null) {
        await this.start(id, kind);
      }
    }
  }

  async #due(projectId: number): Promise<PassKind | null> {
    const { c, store } = this.#d;
    const m = await this.manuscript(projectId);
    // 원고를 고치는 중이면 끝난 뒤에 한 번만 본다
    const writing = c.store.openTasks().some((t) => t.projectId === projectId && t.role === 'writer');
    if (m.sentences.length === 0 || writing || store.running(projectId).length > 0) {
      return null;
    }
    const now = this.#now().getTime();
    const view = await this.view(projectId);
    const trace = store.passes(projectId, 'trace', 1)[0];
    const old = trace === undefined || now - trace.createdAt.getTime() > DAY;
    if (view.trace?.current !== true || (old && (view.counts.STALE > 0 || view.trace.state === 'FAILED'))) {
      return 'trace';
    }
    const review = store.passes(projectId, 'review', 1)[0];
    const clean = view.counts.PROBLEM + view.counts.STALE + view.counts.UNVERIFIED + view.counts.UNCHECKED === 0;
    const reviewed = review !== undefined && (review.digest === m.digest || now - review.createdAt.getTime() < REVIEW_EVERY);
    return clean && !reviewed ? 'review' : null;
  }

  /** 앞 프로세스에서 끊겼거나 연구를 닫아 멈춘 것을 다시 한다. 이미 확인한 문장은 다시 보지 않는다. */
  recover(projectId: number): void {
    const jobs = this.#d.c.jobStore.list({ scope: String(projectId), kinds: ['H_PAPER'], statuses: ['QUEUED', 'RUNNING'] });
    for (const pass of this.#d.store.running(projectId)) {
      if (!jobs.some((j) => (j.input as PaperInput).passId === pass.id)) {
        this.#submit(pass);
      }
    }
  }

  #submit(pass: PaperPassRow): void {
    const what = pass.kind === 'trace' ? '문장과 근거' : '모의 심사';
    const input: PaperInput = { projectId: pass.projectId, passId: pass.id };
    this.#d.c.queue.submit('H_PAPER', String(pass.projectId), `${HARNESS_JOB_LABELS.H_PAPER}: ${what}`, input);
  }

  async #run(job: Job, ctx: JobContext): Promise<{ text: string } | null> {
    const { projectId, passId } = job.input as PaperInput;
    const pass = this.#d.store.pass(passId);
    if (pass === null || pass.state !== 'RUNNING') {
      return null;
    }
    try {
      const text = pass.kind === 'trace' ? await this.#trace(pass, ctx) : await this.#review(pass, ctx);
      return { text };
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submit(pass);
      } else if (!this.#closing && !this.#d.c.projects.isClosed(projectId)) {
        this.#d.store.finish(pass, { state: 'FAILED' }, this.#now());
      }
      throw e;
    }
  }

  async #trace(pass: PaperPassRow, ctx: JobContext): Promise<string> {
    const { store } = this.#d;
    const { projectId } = pass;
    const m = await this.manuscript(projectId);
    const { facts, snap, root } = await this.#facts(projectId, m);
    const seen = new Set<string>();
    // 사용량 한도나 재시작으로 끊겼다가 이어 가는 점검이면 끊기기 전에 본 것을 다시 묻지 않는다
    const done = new Set(facts.checks.filter((x) => x.passId === pass.id).map((x) => x.digest));
    const todo = sentenceViews(facts).flatMap((v, at) => {
      const settled = v.state === 'OK' || v.state === 'UNVERIFIED' || v.state === 'ACCEPTED';
      if (settled || (v.state === 'PROBLEM' && done.has(v.digest)) || seen.has(v.digest)) {
        return [];
      }
      seen.add(v.digest);
      return [{ s: m.sentences[at] as Sentence, at }];
    });
    let twins: Target[] = [];
    const { omissions, settled } = await atMain(this.#d.c, { projectId, root, name: 'check', sha: m.sha }, async (tree) => {
      for (let i = 0; i < todo.length; i += BATCH) {
        ctx.emit('INFO', `문장 ${todo.length}개 가운데 ${i + 1}번부터 확인합니다.`);
        await this.#batch(pass, ctx, m, todo.slice(i, i + BATCH), { snap, root, tree });
      }
      twins = twinsOf(m.sentences, store.checks(projectId), pass.id);
      for (let i = 0; i < twins.length; i += BATCH) {
        ctx.emit('INFO', `문제로 정한 문장과 같은 수치를 쓰는 문장 ${twins.length}개를 같은 잣대로 다시 봅니다.`);
        await this.#batch(pass, ctx, m, twins.slice(i, i + BATCH), { snap, root, tree });
      }
      return this.#omissions(pass, ctx, m, { snap, root, tree });
    });
    const view = paperView((await this.#facts(projectId, m)).facts);
    const bad = view.sentences.filter((s) => s.state === 'PROBLEM');
    const result: TraceResult = {
      total: view.sentences.length,
      checked: todo.length + twins.length - view.counts.UNCHECKED,
      problems: bad.length,
      left: view.counts.UNCHECKED,
      omissions,
      settled,
    };
    store.finish(
      { ...pass, sha: m.sha, digest: m.digest },
      { state: result.left === result.total ? 'FAILED' : 'DONE', trace: result },
      this.#now(),
    );
    store.prune(
      projectId,
      m.sentences.map((s) => s.digest),
    );
    const waiting = view.sentences.filter((s) => s.state === 'UNVERIFIED');
    if (bad.length + omissions.length + waiting.length > 0) {
      this.#d.notify(projectId, traceNotice(bad, omissions, waiting));
    }
    return `문장 ${result.total}개, 문제 ${result.problems}개`;
  }

  async #batch(
    pass: PaperPassRow,
    ctx: JobContext,
    m: Manuscript,
    todo: readonly Target[],
    at: { readonly snap: GovernanceSnapshot; readonly root: string; readonly tree: string },
  ): Promise<void> {
    const { c, store } = this.#d;
    const { projectId } = pass;
    const references = this.#d.references(projectId);
    const facts = {
      evidence: at.snap.evidence,
      verified: c.store.verifiedDigests(projectId),
      references: new Map(references.map((r) => [r.id, r])),
    };
    const first = todo[0]?.at ?? 0;
    const texts = new Map(m.sentences.map((s) => [s.digest, s.text]));
    // 이번 점검의 앞 묶음에서 문제로 정한 것. 같은 말을 묶음마다 다르게 판정하지 않게 한다
    const checks = store.checks(projectId);
    // 문장이 그대로인데 지난번에 적은 문제가 말없이 사라지지 않게 한다
    const earlier = new Map(checks.filter((x) => x.passId !== pass.id && !x.ok).map((x) => [x.digest, x.note]));
    const judged = checks
      .filter((x) => x.passId === pass.id && !x.ok)
      .flatMap((x) => {
        const text = texts.get(x.digest);
        return text === undefined ? [] : [{ text, note: x.note }];
      });
    const left = new Set(todo.map((_, i) => i + 1));
    await this.#agent(pass, ctx, at, {
      tools: ['check_sentences', 'find_papers'],
      prompt: tracePrompt({
        sentences: todo.map((t) => t.s),
        before: m.sentences.slice(Math.max(0, first - BEFORE), first),
        ...facts,
        references,
        judged,
        earlier,
      }),
      host: {
        checkSentences: ({ sentences }) => {
          const wrong: string[] = [];
          const rows = sentences.flatMap((a) => {
            const s = todo[a.n - 1]?.s;
            const problem = s === undefined ? '받은 번호가 아닙니다.' : answerProblem(s, a, facts, earlier.get(s.digest) ?? null);
            if (s === undefined || problem !== null) {
              wrong.push(`${a.n}번: ${problem}`);
              return [];
            }
            left.delete(a.n);
            return [{ ...toCheck(s, a, facts), passId: pass.id, createdAt: this.#now() }];
          });
          store.saveChecks(projectId, rows);
          return [
            `${rows.length}개를 받았습니다.${this.#d.c.quoteNote(
              projectId,
              sentences.flatMap((a) => a.sources),
            )}`,
            ...(wrong.length === 0 ? [] : [`받지 못한 것:\n${wrong.join('\n')}`]),
            left.size === 0 ? '모두 받았습니다. 이제 끝내면 됩니다.' : `남은 번호: ${[...left].join(', ')}`,
          ].join('\n');
        },
      },
    });
    if (left.size > 0) {
      ctx.emit('INFO', `이번 묶음에서 문장 ${left.size}개를 확인하지 못했습니다.`);
    }
  }

  async #omissions(
    pass: PaperPassRow,
    ctx: JobContext,
    m: Manuscript,
    at: { readonly snap: GovernanceSnapshot; readonly root: string; readonly tree: string },
  ): Promise<Required<Pick<TraceResult, 'omissions' | 'settled'>>> {
    const { c, store } = this.#d;
    const earlier = openOmissions(
      store.passes(pass.projectId, 'trace').flatMap((p) => (p.state === 'DONE' && p.trace !== null ? [p.trace] : [])),
    );
    let filed: Required<Pick<TraceResult, 'omissions' | 'settled'>> | null = null;
    await this.#agent(pass, ctx, at, {
      tools: ['file_omissions'],
      prompt: omissionsPrompt({
        files: m.files,
        evidence: at.snap.evidence,
        verified: c.store.verifiedDigests(pass.projectId),
        runs: c.store.runs(pass.projectId, 2000),
        decisions: c.decisions.valid(pass.projectId),
        earlier,
      }),
      host: {
        fileOmissions: (input) => {
          const answers = new Map(input.earlier.map((a) => [a.n, a]));
          const left = earlier.flatMap((_, i) => (answers.has(i + 1) ? [] : [i + 1]));
          if (left.length > 0) {
            return `받지 않았습니다. 지난 점검이 찾은 것 가운데 답이 없는 번호: ${left.join(', ')}. earlier에 답을 더해 전부 다시 내세요.`;
          }
          filed = {
            omissions: [...earlier.filter((_, i) => answers.get(i + 1)?.missing === true), ...input.omissions],
            settled: earlier.flatMap((o, i) => {
              const a = answers.get(i + 1);
              return a === undefined || a.missing ? [] : [{ what: o.what, reason: a.reason }];
            }),
          };
          return '받았습니다. 이제 끝내면 됩니다.';
        },
      },
    });
    if (filed === null) {
      throw new Error('원고 점검이 빠뜨린 것의 확인(file_omissions) 없이 끝났습니다.');
    }
    return filed;
  }

  async #agent(
    pass: PaperPassRow,
    ctx: JobContext,
    at: { readonly snap: GovernanceSnapshot; readonly root: string; readonly tree: string },
    input: {
      readonly tools: readonly ('check_sentences' | 'find_papers' | 'file_omissions')[];
      readonly prompt: string;
      readonly host: Partial<HarnessToolHost>;
    },
  ): Promise<void> {
    const { c } = this.#d;
    await runAgent(c, ctx, {
      role: 'reviewer',
      tools: input.tools,
      projectId: pass.projectId,
      cwd: at.tree,
      prompt: input.prompt,
      appendSystemPrompt: systemPrompt('reviewer', await agentGuide(c, at.root, 'reviewer'), at.snap),
      host: {
        ...refusingHost('원고 점검에는 쓸 수 없는 도구입니다.'),
        findPapers: (q) => c.findPapers(pass.projectId, q),
        ...input.host,
      },
      session: null,
      allowProtected: false,
    });
  }

  /** 원고를 둔 자리의 파일만 꺼낸 폴더에서 읽힌다. */
  async #review(pass: PaperPassRow, ctx: JobContext): Promise<string> {
    const { c, store } = this.#d;
    const { projectId } = pass;
    const { root } = c.projects.requireFolder(projectId);
    const m = await this.manuscript(projectId);
    let filed: ReviewResult | null = null;
    await atDesk(c, { projectId, root, name: `paper-${pass.id}`, sha: m.sha, places: m.places }, (desk) => {
      // 심사자가 연구 과정을 적은 메모를 읽지 않게 지운 원고를 준다
      for (const f of m.files) {
        const { text, leftOut } = withoutNotes(f);
        if (leftOut.length > 0) {
          // 링크였으면 가리키는 곳이 아니라 링크를 바꾼다
          rmSync(join(desk, f.path));
          writeFileSync(join(desk, f.path), text);
        }
      }
      return runAgent(c, ctx, {
        role: 'reviewer',
        tools: ['file_review'],
        projectId,
        cwd: desk,
        prompt: reviewPrompt(m.files.map((f) => f.path)),
        appendSystemPrompt: REVIEW_SYSTEM,
        host: {
          ...refusingHost('심사에는 쓸 수 없는 도구입니다.'),
          fileReview: (r) => {
            filed = r;
            return '심사평을 받았습니다. 이제 끝내면 됩니다.';
          },
        },
        session: null,
        allowProtected: false,
      });
    });
    const review = filed as ReviewResult | null;
    if (review === null) {
      throw new Error('모의 심사가 심사평(file_review) 없이 끝났습니다.');
    }
    store.finish({ ...pass, sha: m.sha, digest: m.digest }, { state: 'DONE', review }, this.#now());
    const serious = review.points.filter((p) => p.severity !== 'minor');
    if (serious.length > 0) {
      this.#d.notify(
        projectId,
        `모의 심사: 고칠 문제 ${serious.length}개.\n${serious.map((p) => `- [${p.severity}] ${p.where}: ${p.point} 제안: ${p.suggestion}`).join('\n')}`,
      );
    }
    return review.summary;
  }
}

export function paperPlaces(text: string | null): string[] {
  try {
    const { paper } = JSON.parse(text ?? '{}') as { paper?: unknown };
    return Array.isArray(paper) ? paper.filter((p): p is string => typeof p === 'string' && p !== '' && !p.startsWith('-')) : [];
  } catch {
    return [];
  }
}
