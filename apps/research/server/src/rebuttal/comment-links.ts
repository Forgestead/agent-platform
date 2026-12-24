import type { HarnessTaskRow, ReviewCommentRow, SubmissionRow } from '../db/schema.ts';
import type { HarnessStore } from '../harness/store.ts';
import { commentState, copied } from './comments.ts';
import { commentNotes, rebuttalNote } from './rebuttal-prompts.ts';
import type { RebuttalStore } from './rebuttal-store.ts';

/** 심사 의견과 연구 작업을 잇는다. 심사평은 비공개라 PR 에 실릴 글에 옮기지 못하게 막는다. */
export class CommentLinks {
  readonly #store: RebuttalStore;
  readonly #tasks: HarnessStore;

  constructor(store: RebuttalStore, tasks: HarnessStore) {
    this.#store = store;
    this.#tasks = tasks;
  }

  /** 의견마다 이은 작업과 상태. */
  withTasks(projectId: number, list: readonly ReviewCommentRow[]) {
    const linked = list.some((c) => c.taskIds.length > 0);
    const tasks = new Map(linked ? this.#tasks.tasks(projectId, 10_000).map((t) => [t.id, t]) : []);
    return list.map((c) => {
      const mine = c.taskIds.flatMap((id): HarnessTaskRow[] => {
        const t = tasks.get(id);
        return t === undefined ? [] : [t];
      });
      return { c, tasks: mine, state: commentState(c, mine) };
    });
  }

  /** 아직 답해야 하는 심사평. 그 뒤에 다시 냈으면 지난 일이다. */
  open(projectId: number): SubmissionRow[] {
    const all = this.#store.submissions(projectId);
    return all.filter((s) => {
      const later = all.filter((x) => x.id > s.id);
      const over = s.result === 'REJECTED' ? later.length > 0 : later.some((x) => x.venueId === s.venueId);
      return s.letter !== '' && !over && s.result !== 'ACCEPTED' && s.result !== 'WITHDRAWN';
    });
  }

  /** 다음 할 일을 정하는 쪽에 주는, 손대지 않은 의견 몇 줄. */
  note(projectId: number): string {
    return rebuttalNote(this.open(projectId).flatMap((s) => this.withTasks(projectId, this.#store.comments(s.id))));
  }

  /** 작업자에게 줄 의견. */
  taskNotes(task: HarnessTaskRow): string {
    return commentNotes(this.#store.byProject(task.projectId).filter((c) => c.taskIds.includes(task.id)));
  }

  /** 맡길 작업에 적은 의견 번호와 글이 맞는지. 문제가 없으면 null. */
  problem(projectId: number, ids: readonly number[], text: string): string | null {
    const all = this.#store.byProject(projectId);
    const wrong = ids.filter((id) => !all.some((c) => c.id === id));
    return wrong.length > 0 ? `없는 심사 의견입니다: ${wrong.join(', ')}` : leak(all, text);
  }

  /** PR 에 실릴 글이 심사평을 그대로 옮겼으면 까닭. */
  leaked(projectId: number, text: string): string | null {
    return leak(this.#store.byProject(projectId), text);
  }

  link(projectId: number, ids: readonly number[], taskId: number): void {
    for (const c of this.#store.byProject(projectId).filter((x) => ids.includes(x.id))) {
      this.#store.update(c, { taskIds: [...c.taskIds, taskId], confirmedAt: null });
    }
  }
}

function leak(all: readonly ReviewCommentRow[], text: string): string | null {
  const hit = all.find((c) => copied(c.quote, text));
  return hit === undefined
    ? null
    : `의견 ${hit.id}의 문장이 그대로 들어 있습니다. 심사평은 비공개인데 이 글은 PR에 실립니다. 할 일만 자기 말로 적으세요.`;
}
