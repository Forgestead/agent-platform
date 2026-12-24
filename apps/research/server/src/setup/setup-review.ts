import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { HARNESS_JOB_LABELS } from '../api/harness.ts';
import type { Objection, SetupReview } from '../api/setup.ts';
import type { ResearchSetupRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import { type HarnessContext, runAgent } from '../harness/agent-run.ts';
import { refusingHost } from '../harness/harness-tools.ts';
import { OBJECTION_SYSTEM, objectionPrompt } from './prompts.ts';
import { type SetupStore, stepOf } from './setup-store.ts';

interface ObjectInput {
  readonly projectId: number;
  /** 검토하는 후보나 초안을 남긴 작업. */
  readonly of: number;
}

/**
 * 반대 검토: 주장 후보와 기준 문서 초안의 약한 점을, 그것을 만들지 않은 새 세션이 찾는다. 연구자가 고를 때 함께 보일 뿐 고르는 것을 막지 않는다.
 */
export class SetupReviewer {
  readonly #c: HarnessContext;
  readonly #store: SetupStore;
  #closing = false;

  constructor(c: HarnessContext, store: SetupStore) {
    this.#c = c;
    this.#store = store;
    c.queue.handle('H_OBJECT', (job, ctx) => c.gate.run(ctx, false, () => this.#run(job, ctx)));
  }

  close(): void {
    this.#closing = true;
  }

  /** 후보나 초안을 남긴 작업이 끝났다. */
  after(projectId: number, jobId: number): void {
    const row = this.#store.find(projectId);
    if (row !== null && row.recordedJobId === jobId && items(row) > 0) {
      this.#start(projectId, jobId);
    }
  }

  /** 실패한 검토를 다시 한다. */
  again(projectId: number): void {
    const row = this.#store.get(projectId);
    if (row.recordedJobId === null || items(row) === 0) {
      throw new ConflictError('검토할 후보나 초안이 없습니다.');
    }
    if (row.review?.state === 'RUNNING' && row.review.of === row.recordedJobId) {
      throw new ConflictError('이미 검토하고 있습니다.');
    }
    this.#start(projectId, row.recordedJobId);
  }

  /** 앞 프로세스에서 끊겼거나 연구를 닫아 멈춘 것을 다시 한다. */
  recover(projectId: number): void {
    const row = this.#store.find(projectId);
    const jobs = this.#c.jobStore.list({ scope: String(projectId), kinds: ['H_OBJECT'], statuses: ['QUEUED', 'RUNNING'] });
    if (row?.review?.state === 'RUNNING' && row.doneAt === null && jobs.length === 0) {
      this.#submit({ projectId, of: row.review.of });
    }
  }

  #start(projectId: number, of: number): void {
    this.#store.setReview(projectId, { of, state: 'RUNNING', notes: [] });
    this.#submit({ projectId, of });
  }

  #submit(input: ObjectInput): void {
    this.#c.queue.submit('H_OBJECT', String(input.projectId), HARNESS_JOB_LABELS.H_OBJECT, input);
  }

  /** 검토하는 사이에 후보나 초안이 바뀌었으면 null. */
  #current({ projectId, of }: ObjectInput): ResearchSetupRow | null {
    const row = this.#store.find(projectId);
    return row !== null && row.doneAt === null && row.recordedJobId === of && row.review?.of === of && items(row) > 0 ? row : null;
  }

  async #run(job: Job, ctx: JobContext): Promise<{ text: string } | null> {
    const input = job.input as ObjectInput;
    const row = this.#current(input);
    if (row === null) {
      return null;
    }
    const save = (state: SetupReview['state'], notes: readonly Objection[]) => {
      if (this.#current(input) !== null) {
        this.#store.setReview(input.projectId, { of: input.of, state, notes });
      }
    };
    try {
      const notes = await this.#ask(row, ctx);
      save('DONE', notes);
      return { text: `약한 점 ${notes.length}개` };
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submit(input);
      } else if (!this.#closing && !this.#c.projects.isClosed(input.projectId)) {
        save('FAILED', []);
      }
      throw e;
    }
  }

  async #ask(row: ResearchSetupRow, ctx: JobContext): Promise<readonly Objection[]> {
    const count = items(row);
    let filed: readonly Objection[] | null = null;
    await runAgent(this.#c, ctx, {
      role: 'auditor',
      tools: ['file_objections'],
      web: true,
      projectId: row.projectId,
      cwd: this.#c.projects.requireFolder(row.projectId).root,
      prompt: objectionPrompt(row),
      appendSystemPrompt: OBJECTION_SYSTEM,
      host: {
        ...refusingHost('반대 검토에는 쓸 수 없는 도구입니다.'),
        fileObjections: ({ notes }) => {
          const missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => notes.filter((x) => x.no === n).length !== 1);
          if (missing.length > 0 || notes.length !== count) {
            throw new InputError(`1에서 ${count}까지 번호마다 하나씩 적으세요.`);
          }
          filed = notes.toSorted((a, b) => a.no - b.no);
          return '받았습니다. 이제 끝내면 됩니다.';
        },
      },
      session: null,
      allowProtected: false,
    });
    if (filed === null) {
      throw new Error('의견(file_objections)을 내지 않고 끝났습니다.');
    }
    return filed;
  }
}

/** 지금 단계에서 검토할 것의 수: 후보, 또는 초안의 하위 주장. */
function items(row: ResearchSetupRow): number {
  const step = stepOf(row);
  return step === 'CLAIM' ? (row.proposal?.candidates.length ?? 0) : step === 'DOCS' ? (row.draft?.subclaims.length ?? 0) : 0;
}
