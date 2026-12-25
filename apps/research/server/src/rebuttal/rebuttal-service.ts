import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { HARNESS_JOB_LABELS, taskProgress } from '../api/harness.ts';
import type { ReviewBoard } from '../api/review.ts';
import type { SubmissionRow } from '../db/schema.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { agentGuide, type HarnessContext, mainSnapshot, runAgent } from '../harness/agent-run.ts';
import { evidenceDigest } from '../harness/evidence-check.ts';
import { refusingHost } from '../harness/harness-tools.ts';
import { atMain } from '../harness/main-tree.ts';
import { systemPrompt } from '../harness/prompts.ts';
import { type Sentence, sentencesOf } from '../paper/manuscript.ts';
import type { PaperService } from '../paper/paper-service.ts';
import type { PaperStore } from '../paper/paper-store.ts';
import type { SubmissionStore } from '../submission/submission-store.ts';
import type { CommentLinks } from './comment-links.ts';
import { changedSentences, madeUp, uncovered, unknownNumbers } from './comments.ts';
import { answersPrompt, SPLIT_SYSTEM, splitNotice, splitPrompt } from './rebuttal-prompts.ts';
import type { RebuttalStore } from './rebuttal-store.ts';
import type { CommentsInput } from './rebuttal-tools.ts';
import { responseLetter } from './response-letter.ts';

type What = 'split' | 'answer';
interface ReplyInput {
  readonly projectId: number;
  readonly submissionId: number;
  readonly what: What;
}

export interface RebuttalDeps {
  readonly c: HarnessContext;
  readonly store: RebuttalStore;
  readonly links: CommentLinks;
  readonly submissions: SubmissionStore;
  readonly paper: PaperService;
  readonly papers: PaperStore;
  readonly notify: (projectId: number, text: string) => void;
  readonly now?: (() => number) | undefined;
}

const LETTER_MAX = 60_000;
/** 심사평에서 빠진 글을 되묻는 횟수. 그 뒤에는 받고, 남은 글을 사람에게 보인다. */
const ASK_AGAIN = 2;

/**
 * 심사 대응: 심사평을 의견마다 나눠 작업으로 잇고, 끝난 작업과 바뀐 문장에서 답변의 초안을 만든다. 답변은 사람이 확인하고 보낸다.
 */
export class RebuttalService {
  readonly #d: RebuttalDeps;
  #closing = false;

  constructor(deps: RebuttalDeps) {
    this.#d = deps;
    deps.c.queue.handle('H_REPLY', (job, ctx) => deps.c.gate.run(ctx, false, () => this.#run(job, ctx)));
  }

  #now(): Date {
    return new Date(this.#d.now?.() ?? Date.now());
  }

  close(): void {
    this.#closing = true;
  }

  // ── 보기

  #submission(projectId: number, id: number): SubmissionRow {
    const row = this.#d.store.submission(id);
    if (row === null || row.projectId !== projectId) {
      throw new NotFoundError('이 프로젝트의 투고 기록이 아닙니다.');
    }
    return row;
  }

  async board(projectId: number, submissionId: number): Promise<ReviewBoard> {
    const row = this.#submission(projectId, submissionId);
    const comments = this.#d.store.comments(submissionId);
    const linked = comments.some((c) => c.changes.length > 0);
    const now = new Set(linked ? (await this.#d.paper.manuscript(projectId)).sentences.map((s) => s.digest) : []);
    return {
      submissionId,
      letter: row.letter,
      reading: row.reading,
      answering: row.answering,
      leftover: row.leftover,
      comments: this.#d.links.withTasks(projectId, comments).map(({ c, tasks, state }) => ({
        id: c.id,
        no: c.no,
        reviewer: c.reviewer,
        quote: c.quote,
        ask: c.ask,
        major: c.major,
        need: c.need,
        state,
        tasks: tasks.map((t) => ({ id: t.id, title: t.title, progress: taskProgress(t.state) })),
        answer: c.answer,
        changes: c.changes,
        stale: c.changes.some((s) => !now.has(s.digest)),
        left: c.left,
        unknown: c.unknown,
      })),
    };
  }

  async letter(projectId: number, submissionId: number): Promise<{ readonly name: string; readonly text: string }> {
    const row = this.#submission(projectId, submissionId);
    const name = this.#venue(row);
    return { name, text: responseLetter(name, await this.board(projectId, submissionId)) };
  }

  #venue(row: SubmissionRow): string {
    return this.#d.submissions.venue(row.venueId)?.name ?? '';
  }

  // ── 사람의 조작

  /** 심사평을 넣는다. 다시 넣으면 의견을 새로 나누되, 같은 문장의 의견은 작업과 답변을 이어받는다. */
  receive(projectId: number, submissionId: number, letter: string): void {
    const row = this.#submission(projectId, submissionId);
    const text = letter.trim();
    if (text === '') {
      throw new InputError('심사평을 붙여 넣어 주세요.');
    }
    if (text.length > LETTER_MAX) {
      throw new InputError(`심사평은 ${LETTER_MAX.toLocaleString('en-US')}자까지 넣을 수 있습니다.`);
    }
    this.#requireIdle(row);
    this.#d.store.saveLetter(row, { letter: text, reading: 'RUNNING' });
    // 사람이 심사평을 준 것이므로, 자동 진행이 꺼져 있어도 다음 할 일을 정하게 한다
    this.#d.c.store.refillBudget(projectId);
    this.#d.c.projects.setStage(projectId, 'REVIEW');
    this.#submit(row, 'split');
  }

  /** 답변의 초안을 쓴다. 이미 있는 답변은 덮지 않는다(다시 쓰게 하려면 사람이 지운다). */
  draft(projectId: number, submissionId: number): void {
    const row = this.#submission(projectId, submissionId);
    this.#requireIdle(row);
    if (this.#toAnswer(row).length === 0) {
      throw new InputError('답변을 쓸 의견이 없습니다. 다시 쓰게 하려면 그 답변을 지우세요.');
    }
    this.#d.store.saveLetter(row, { answering: 'RUNNING' });
    this.#submit(row, 'answer');
  }

  #requireIdle(row: SubmissionRow): void {
    if (row.reading === 'RUNNING' || row.answering === 'RUNNING') {
      throw new ConflictError('이 심사평으로 하는 일이 아직 끝나지 않았습니다.');
    }
  }

  #toAnswer(row: SubmissionRow) {
    return this.#d.links.withTasks(row.projectId, this.#d.store.comments(row.id)).filter((x) => x.state === 'OPEN' || x.state === 'READY');
  }

  /** 사람이 답변을 고치거나 확인한다. */
  answer(projectId: number, commentId: number, input: { readonly answer: string; readonly confirmed: boolean }): number {
    const c = this.#d.store.byProject(projectId).find((x) => x.id === commentId);
    if (c === undefined) {
      throw new NotFoundError('이 프로젝트의 심사 의견이 아닙니다.');
    }
    const answer = input.answer.trim().slice(0, 8000);
    if (input.confirmed && answer === '') {
      throw new InputError('답변을 적은 뒤 확인해 주세요.');
    }
    const now = this.#now();
    this.#d.store.update(c, {
      answer,
      left: '',
      unknown: answer === c.answer ? c.unknown : [],
      ...(answer === '' ? { changes: [] } : {}),
      answeredAt: answer === '' ? null : now,
      confirmedAt: input.confirmed ? now : null,
    });
    return c.submissionId;
  }

  // ── 흐름

  /** 답변을 써서 다시 내야 하는 심사평. */
  #revising(projectId: number): SubmissionRow[] {
    return this.#d.links.open(projectId).filter((s) => s.result === 'REVISION');
  }

  /** 자동 진행 중인 연구: 고칠 것을 다 고쳤으면 답변의 초안을 쓴다. */
  tick(): void {
    for (const id of this.#d.c.store.autoProjects()) {
      for (const row of this.#revising(id).filter((s) => s.reading === 'DONE' && s.answering !== 'RUNNING' && s.answering !== 'FAILED')) {
        const items = this.#d.links.withTasks(id, this.#d.store.comments(row.id));
        const waiting = items.some((x) => x.state === 'WORKING' || (x.state === 'OPEN' && (x.c.need === 'change' || x.c.left !== '')));
        if (!waiting && items.some((x) => x.state === 'OPEN' || x.state === 'READY')) {
          this.draft(id, row.id);
        }
      }
    }
  }

  recover(projectId: number): void {
    const jobs = this.#d.c.jobStore.list({ scope: String(projectId), kinds: ['H_REPLY'], statuses: ['QUEUED', 'RUNNING'] });
    const busy = (id: number, what: What) =>
      jobs.some((j) => (j.input as ReplyInput).submissionId === id && (j.input as ReplyInput).what === what);
    for (const row of this.#d.store.submissions(projectId)) {
      if (row.reading === 'RUNNING' && !busy(row.id, 'split')) {
        this.#submit(row, 'split');
      }
      if (row.answering === 'RUNNING' && !busy(row.id, 'answer')) {
        this.#submit(row, 'answer');
      }
    }
  }

  #submit(row: SubmissionRow, what: What): void {
    const input: ReplyInput = { projectId: row.projectId, submissionId: row.id, what };
    const title = `${this.#venue(row)} ${what === 'split' ? '심사 의견 나누기' : '답변 초안'}`;
    this.#d.c.queue.submit('H_REPLY', String(row.projectId), `${HARNESS_JOB_LABELS.H_REPLY}: ${title}`, input);
  }

  async #run(job: Job, ctx: JobContext): Promise<{ text: string } | null> {
    const { submissionId, what, projectId } = job.input as ReplyInput;
    const row = this.#d.store.submission(submissionId);
    const key = what === 'split' ? 'reading' : 'answering';
    if (row === null || row[key] !== 'RUNNING') {
      return null;
    }
    try {
      return { text: what === 'split' ? await this.#split(row, ctx) : await this.#answers(row, ctx) };
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submit(row, what);
      } else if (!this.#closing && !this.#d.c.projects.isClosed(projectId)) {
        this.#d.store.saveLetter(row, { [key]: 'FAILED' });
      }
      throw e;
    }
  }

  /** 심사평만 주고 빈 폴더에서 나눈다. 고친 쪽의 사정을 알면 불리한 의견을 줄여 읽는다. */
  async #split(row: SubmissionRow, ctx: JobContext): Promise<string> {
    const { c, store } = this.#d;
    const desk = join(c.home, 'worktrees', `p${row.projectId}`, `letter-${row.id}`);
    rmSync(desk, { recursive: true, force: true });
    mkdirSync(desk, { recursive: true });
    let filed: { readonly input: CommentsInput; readonly leftover: readonly string[] } | null = null;
    let asked = 0;
    try {
      await runAgent(c, ctx, {
        role: 'reviewer',
        tools: ['file_comments'],
        projectId: row.projectId,
        cwd: desk,
        prompt: splitPrompt(row.letter),
        appendSystemPrompt: SPLIT_SYSTEM,
        host: {
          ...refusingHost('심사평을 나누는 데에는 쓸 수 없는 도구입니다.'),
          fileComments: (input) => {
            const wrong = madeUp(row.letter, input);
            if (wrong.length > 0) {
              throw new InputError(`심사평에 그대로 있지 않은 글입니다. 원문을 그대로 옮기세요: ${wrong.join(', ')}번`);
            }
            const leftover = uncovered(row.letter, input);
            filed = { input, leftover };
            if (leftover.length > 0 && asked < ASK_AGAIN) {
              asked += 1;
              return `아직 넣지 않은 글이 있습니다. 의견이나 skipped 에 넣어 전부 다시 내세요:\n${leftover.map((l) => `- ${l}`).join('\n')}`;
            }
            return '받았습니다. 이제 끝내면 됩니다.';
          },
        },
        session: null,
        allowProtected: false,
      });
    } finally {
      rmSync(desk, { recursive: true, force: true });
    }
    const got = filed as { readonly input: CommentsInput; readonly leftover: readonly string[] } | null;
    if (got === null) {
      throw new Error('심사 의견(file_comments)을 내지 않고 끝났습니다.');
    }
    store.replace(row, got.input.comments);
    store.saveLetter(row, { reading: 'DONE', leftover: got.leftover });
    const list = store.comments(row.id);
    log.info(`연구 ${row.projectId} 의 심사 의견 ${list.length}개를 나눴습니다.`);
    this.#d.notify(row.projectId, splitNotice(this.#venue(row), list));
    return `심사 의견 ${list.length}개`;
  }

  /** 낸 투고본의 문장. */
  async #sentSentences(row: SubmissionRow, root: string): Promise<Sentence[]> {
    const version = this.#d.papers.versions(row.projectId).find((v) => v.id === row.versionId);
    const files = await Promise.all(
      (version?.files ?? []).map(async (path) => ({ path, text: (await this.#d.c.git.show(root, version?.sha ?? '', path)) ?? '' })),
    );
    return files.flatMap(sentencesOf);
  }

  async #answers(row: SubmissionRow, ctx: JobContext): Promise<string> {
    const { c, store, paper } = this.#d;
    const { projectId } = row;
    const { root } = c.projects.requireFolder(projectId);
    const todo = this.#toAnswer(row);
    // 방금 병합된 작업의 문장까지 받아야 고친 곳을 놓치지 않는다
    await c.git.fetchMain(root).catch((e: unknown) => log.warn(`연구 ${projectId} 의 main 을 받지 못했습니다: ${(e as Error).message}`));
    const [snap, now, sent] = await Promise.all([mainSnapshot(c, root), paper.manuscript(projectId), this.#sentSentences(row, root)]);
    const verified = c.store.verifiedDigests(projectId);
    const changes = changedSentences(sent, now.sentences);
    const left = new Set(todo.map((x) => x.c.no));
    // 답을 쓰는 사이에 사람이 확인했거나 새 작업이 붙은 의견은 덮지 않는다
    const free = (id: number) => this.#toAnswer(row).some((x) => x.c.id === id);
    const unfinished: string[] = [];
    const evidence = snap.evidence.filter((e) => verified.has(evidenceDigest(e)));
    const known = [...now.sentences.map((x) => x.text), ...evidence.flatMap((e) => [e.title, ...Object.values(e.fields)])];
    const asked = new Set<number>();
    const guide = await agentGuide(c, root, 'reviewer');
    await atMain(c, { projectId, root, name: 'check' }, (tree) =>
      runAgent(c, ctx, {
        role: 'reviewer',
        tools: ['file_answers', 'find_papers'],
        projectId,
        cwd: tree,
        prompt: answersPrompt({ venue: this.#venue(row), comments: todo, changes, evidence }),
        appendSystemPrompt: systemPrompt('reviewer', guide, snap),
        host: {
          ...refusingHost('답변을 쓰는 데에는 쓸 수 없는 도구입니다.'),
          findPapers: (q) => c.findPapers(projectId, q),
          fileAnswers: ({ answers }) => {
            const wrong: string[] = [];
            for (const a of answers) {
              const item = todo.find((x) => x.c.no === a.no);
              const cited = a.changes.flatMap((n) => changes[n - 1] ?? []);
              const problem =
                item === undefined
                  ? '받은 번호가 아닙니다.'
                  : cited.length !== a.changes.length
                    ? '바뀐 문장에 없는 번호를 적었습니다.'
                    : a.answer === '' && a.left === ''
                      ? 'answer 와 left 가 모두 비었습니다.'
                      : null;
              if (item === undefined || problem !== null) {
                wrong.push(`의견 ${a.no}: ${problem}`);
                continue;
              }
              const unknown = unknownNumbers(a.answer, [
                ...known,
                item.c.quote,
                ...item.tasks.map((t) => `${t.title} ${t.submission?.summary ?? ''}`),
              ]);
              if (unknown.length > 0 && !asked.has(a.no)) {
                asked.add(a.no);
                wrong.push(`의견 ${a.no}: 원고와 근거에 없는 수입니다(${unknown.join(', ')}). 확인해 고쳐 다시 내세요.`);
                continue;
              }
              left.delete(a.no);
              if (free(item.c.id)) {
                store.update(item.c, {
                  answer: a.answer,
                  changes: cited,
                  left: a.left,
                  unknown,
                  answeredAt: this.#now(),
                  confirmedAt: null,
                });
                if (a.left !== '') {
                  unfinished.push(`- 의견 ${item.c.id} ${item.c.ask}: ${a.left}`);
                }
              }
            }
            return [
              ...(wrong.length === 0 ? [] : [`받지 못한 것:\n${wrong.join('\n')}`]),
              left.size === 0 ? '모두 받았습니다. 이제 끝내면 됩니다.' : `남은 의견: ${[...left].join(', ')}`,
            ].join('\n');
          },
        },
        session: null,
        allowProtected: false,
      }),
    );
    if (left.size > 0) {
      throw new Error(`의견 ${[...left].join(', ')}의 답변(file_answers)을 내지 않고 끝났습니다.`);
    }
    store.saveLetter(row, { answering: 'DONE' });
    if (unfinished.length > 0) {
      this.#d.notify(projectId, `답변을 쓰려면 아직 할 일이 있는 심사 의견입니다.\n${unfinished.join('\n')}`);
    }
    return `답변 ${todo.length - unfinished.length}개, 할 일이 남은 의견 ${unfinished.length}개`;
  }

  /** 사람이 확인할 답변이 있는 투고(통합 화면의 확인할 일). 쓰는 중이거나 작업이 남았으면 아직 부르지 않는다. */
  shell(
    projectId: number,
  ): readonly { readonly row: SubmissionRow; readonly venue: string; readonly waiting: number; readonly at: Date }[] {
    return this.#revising(projectId).flatMap((row) => {
      const items = this.#d.links.withTasks(projectId, this.#d.store.comments(row.id));
      const drafts = items.filter((x) => x.state === 'ANSWERED');
      return drafts.length === 0 || row.answering === 'RUNNING' || items.some((x) => x.state === 'WORKING' || x.state === 'READY')
        ? []
        : [
            {
              row,
              venue: this.#venue(row),
              waiting: drafts.length,
              at: new Date(Math.max(...drafts.map((x) => x.c.answeredAt?.getTime() ?? 0))),
            },
          ];
    });
  }
}
