import { join } from 'node:path';

import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';

import { HARNESS_JOB_LABELS, MAX_FIX_ROUNDS, ROLE_LABELS, type Submission, TERMINAL_TASK_STATES } from '../api/harness.ts';
import type { HarnessRunRow, HarnessTaskRow } from '../db/schema.ts';
import { agentGuide, type AgentRunResult, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { SCOPE, scopeChangeNeedsApproval } from './governance.ts';
import { bringResults, keepResults } from './kept.ts';
import { mayStart } from './loop-progress.ts';
import { issuesText, resumedPrompt, systemPrompt } from './prompts.ts';
import { publishTask } from './publish.ts';
import { protectedChanges } from './roles.ts';
import { verifyTask } from './verify-flow.ts';
import { workerHost, type WorkInput, type WorkMode, workPrompt } from './work-turn.ts';

/** 끊긴 작업을 이어서 하는 최대 횟수. */
const MAX_RESTARTS = 3;

export interface VerifyInput {
  readonly projectId: number;
  readonly taskId: number;
}

/**
 * 작업 하나의 흐름: 작업 트리 만들기 -> 작업자 -> 커밋(훅) -> 검증 -> (수정 -> 커밋 -> 재검증)* -> PR -> CI -> 병합.
 * 단계가 끝날 때마다 상태를 남기고, 끝(병합, 실패, 사람 판단)에는 Manager 에게 알린다.
 */
export class TaskFlow {
  readonly #c: HarnessContext;
  readonly #notify: (projectId: number, text: string) => void;
  /** 알릴 말은 없지만 사람을 기다리거나 그만둔 일: 자동 진행이 다음 일로 넘어간다. */
  readonly #parked: (projectId: number) => void;
  #closing = false;

  constructor(c: HarnessContext, notify: (projectId: number, text: string) => void, parked: (projectId: number) => void) {
    this.#c = c;
    this.#notify = notify;
    this.#parked = parked;
  }

  /** 작업을 줄에 넣는다. 닫은 연구면 넣지 않는다(다시 열면 `recover` 가 잇는다). */
  submitWork(task: HarnessTaskRow, mode: WorkMode, note?: string, resumed = false): void {
    if (this.#c.projects.isClosed(task.projectId)) {
      return;
    }
    const input: WorkInput = {
      projectId: task.projectId,
      taskId: task.id,
      mode,
      ...(note === undefined ? {} : { note }),
      ...(resumed ? { resumed } : {}),
    };
    this.#c.queue.submit('H_WORK', String(task.projectId), `${ROLE_LABELS[task.role]}: #${task.id} ${task.title}`, input);
  }

  #submitVerify(task: HarnessTaskRow): void {
    if (this.#c.projects.isClosed(task.projectId)) {
      return;
    }
    const input: VerifyInput = { projectId: task.projectId, taskId: task.id };
    this.#c.queue.submit('H_VERIFY', String(task.projectId), `${HARNESS_JOB_LABELS.H_VERIFY}: #${task.id} ${task.title}`, input);
  }

  /** 서버를 끄는 중이다. 끊긴 차례를 취소로 적지 않고 다음 기동에 이어 간다. */
  close(): void {
    this.#closing = true;
  }

  /** 멈춰 있던 작업을 이어 간다: 시작하지 않은 것, 기다리던 실험이 끝난 것, 앞 프로세스에서 끊긴 것. */
  wake(projectId: number): void {
    for (const task of this.#c.store.openTasks().filter((t) => t.projectId === projectId && !this.#hasJob(t))) {
      switch (task.state) {
        case 'QUEUED':
          this.submitWork(task, 'start');
          break;
        case 'WAITING_RUN':
          this.#runsDone(task);
          break;
        default:
      }
    }
  }

  /** 앞 프로세스에서 차례가 끊긴 작업을 그 자리에서 다시 한다. 되풀이해 끊기면 실패로 닫는다. */
  recover(task: HarnessTaskRow): void {
    if (this.#hasJob(task)) {
      return;
    }
    if (task.restarts >= MAX_RESTARTS) {
      this.#fail(task, `이어서 하던 중 ${MAX_RESTARTS}번 끊겼습니다. 로그를 확인하고 다시 요청해 주세요.`);
      return;
    }
    const again = this.#c.store.updateTask(task.id, { restarts: task.restarts + 1 });
    switch (task.state) {
      case 'WORKING':
      case 'FIXING': {
        const last = this.#lastWork(task);
        // 검증이나 규칙 검사가 돌려보낸 뒤 줄에 넣기 전에 끊겼으면 처음부터가 아니라 고치기부터 한다
        const returned = task.state === 'FIXING' && (last?.mode ?? 'start') === 'start';
        this.submitWork(again, returned ? 'fix' : (last?.mode ?? 'start'), last?.note, true);
        break;
      }
      case 'COMMITTING':
        void this.commit(again).catch((e: unknown) => this.#fail(again, `커밋하지 못했습니다: ${(e as Error).message}`));
        break;
      case 'VERIFYING':
        this.#submitVerify(again);
        break;
      default:
    }
  }

  #hasJob(task: HarnessTaskRow): boolean {
    return this.#c.jobStore
      .list({ scope: String(task.projectId), kinds: ['H_WORK', 'H_VERIFY'], statuses: ['QUEUED', 'RUNNING'] })
      .some((j) => (j.input as { taskId?: number }).taskId === task.id);
  }

  /** 그 작업이 마지막으로 받은 차례. */
  #lastWork(task: HarnessTaskRow): WorkInput | null {
    const mine = this.#c.jobStore
      .list({ scope: String(task.projectId), kinds: ['H_WORK'], limit: 200 })
      .filter((j) => (j.input as WorkInput).taskId === task.id)
      .sort((a, b) => b.id - a.id);
    return (mine[0]?.input as WorkInput | undefined) ?? null;
  }

  #paused(projectId: number): boolean {
    return !mayStart(this.#c.store.settings(projectId).auto);
  }

  /** 작업자 차례(H_WORK 처리기). */
  async work(job: Job, ctx: JobContext): Promise<AgentRunResult | null> {
    const input = job.input as WorkInput;
    const s = this.#c.store;
    let task = s.task(input.taskId);
    if (TERMINAL_TASK_STATES.includes(task.state)) {
      return null;
    }
    if (input.mode === 'start' && input.resumed !== true && this.#paused(task.projectId)) {
      return null; // 일시정지: 재개하면 `wake` 가 다시 넣는다
    }
    try {
      task = await this.#prepare(task);
      s.setState(task.id, input.mode === 'start' ? 'WORKING' : 'FIXING');
      const root = this.#c.projects.requireFolder(task.projectId).root;
      let submitted: Submission | null = null;
      const toolHost = workerHost(this.#c, task, (sub) => {
        submitted = sub;
      });
      const notes = input.mode === 'start' ? this.#c.taskNotes(task, await mainSnapshot(this.#c, root)) : '';
      const base = [workPrompt(this.#c, task, input), notes, input.mode === 'start' ? this.#c.comments.taskNotes(task) : '']
        .filter((t) => t !== '')
        .join('\n\n');
      const prompt = input.resumed === true ? resumedPrompt(base) : base;
      const result = await runAgent(this.#c, ctx, {
        role: task.role,
        projectId: task.projectId,
        cwd: task.worktree ?? root,
        prompt,
        appendSystemPrompt: systemPrompt(task.role, await agentGuide(this.#c, root, task.role), await mainSnapshot(this.#c, root)),
        host: toolHost,
        session: input.mode === 'start' && input.resumed !== true ? null : task.sessionId,
        allowProtected: this.#approved(task),
      });
      task = s.updateTask(task.id, { sessionId: result.sessionId });
      const sub = submitted as Submission | null;
      if (sub === null) {
        this.#fail(task, `작업자가 submit_work 없이 끝났습니다. 마지막 답: ${result.text.slice(0, 300)}`);
        return result;
      }
      task = s.updateTask(task.id, { submission: sub });
      for (const f of sub.followups) {
        s.addFollowup(task.projectId, task.id, f, `작업 #${task.id} 에서 나온 후속 후보`);
      }
      const waiting = sub.awaitRuns.filter((id) => ['STARTING', 'RUNNING'].includes(s.run(id).state));
      if (waiting.length > 0) {
        s.setState(task.id, 'WAITING_RUN');
        ctx.emit('INFO', `실험 실행 ${waiting.join(', ')} 이 끝나기를 기다립니다.`);
        return result;
      }
      await this.commit(task);
      return result;
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        // 줄이 한도가 풀릴 때까지 쉰다. 그 뒤에 같은 차례를 이어서 한다
        const kept = e.run === null ? s.task(task.id) : s.updateTask(task.id, { sessionId: e.run.sessionId });
        this.submitWork(kept, input.mode, input.note, true);
      } else if (!ctx.signal.aborted) {
        this.#fail(s.task(task.id), `작업자 실행 실패: ${(e as Error).message}`);
      } else if (!this.#closing && !this.#c.projects.isClosed(task.projectId)) {
        s.setState(task.id, 'CANCELLED', '중단했습니다.');
        this.#parked(task.projectId);
      }
      throw e;
    }
  }

  /** 작업 트리와 브랜치를 만든다(처음 한 번). 연구 저장소 훅을 켠다. */
  async #prepare(task: HarnessTaskRow): Promise<HarnessTaskRow> {
    if (task.worktree !== null) {
      return task;
    }
    const root = this.#c.projects.requireFolder(task.projectId).root;
    await this.#c.git.ensureHooks(root);
    const base = await this.#c.git.fetchMain(root);
    const slug = task.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 30);
    const branch = `agent/t${task.id}-${task.role}${slug === '' ? '' : `-${slug}`}`;
    const worktree = join(this.#c.home, 'worktrees', `p${task.projectId}`, `t${task.id}`);
    await this.#c.git.addWorktree(root, worktree, branch, base);
    await bringResults(this.#c, task, worktree);
    return this.#c.store.updateTask(task.id, { branch, worktree, baseSha: base, headSha: base });
  }

  #approved(task: HarnessTaskRow): boolean {
    return task.approvalId !== null && this.#c.store.approval(task.approvalId).state === 'APPROVED';
  }

  /** 실험 실행이 끝났을 때: 그것을 기다리던 작업이 모두 끝났으면 작업자를 다시 부른다. */
  onRunFinished(run: HarnessRunRow): void {
    if (run.taskId === null) {
      return;
    }
    const task = this.#c.store.task(run.taskId);
    if (task.state === 'WAITING_RUN' && !this.#paused(task.projectId)) {
      this.#runsDone(task);
    }
  }

  #runsDone(task: HarnessTaskRow): void {
    const ids = (task.submission as Submission | null)?.awaitRuns ?? [];
    if (ids.every((id) => !['STARTING', 'RUNNING'].includes(this.#c.store.run(id).state))) {
      this.submitWork(task, 'runs-done');
    }
  }

  /** 바뀐 것을 커밋한다. 보호 파일과 범위 변경은 승인을 받고, 훅이 막으면 작업자에게 돌린다. */
  async commit(task: HarnessTaskRow): Promise<void> {
    const s = this.#c.store;
    const wt = task.worktree ?? '';
    s.setState(task.id, 'COMMITTING');
    const changed = await this.#c.git.changedFiles(wt);
    if (!this.#approved(task)) {
      const reasons = await this.#approvalReasons(task, changed);
      if (reasons.length > 0) {
        const approval = s.addApproval({
          projectId: task.projectId,
          taskId: task.id,
          kind: 'protected-change',
          title: `작업 #${task.id}「${task.title}」이 승인이 필요한 파일을 바꿨습니다`,
          reason: reasons.join('\n'),
          proposal: `바뀐 파일:\n${changed.map((f) => `- ${f}`).join('\n')}\n\n작업 트리: ${wt}`,
        });
        s.updateTask(task.id, { state: 'AWAITING_APPROVAL', approvalId: approval.id });
        this.#parked(task.projectId);
        return;
      }
    }
    if (changed.length > 0) {
      const result = await this.#c.git.commitAll(wt, `agent(${task.role}): ${task.title} (작업 #${task.id})`);
      if (!result.ok) {
        if (task.iteration >= MAX_FIX_ROUNDS) {
          this.#escalate(task, `규칙 검사(git hook)를 ${MAX_FIX_ROUNDS}번 넘지 못했습니다:\n${result.output.slice(0, 1500)}`);
          return;
        }
        const next = s.updateTask(task.id, { iteration: task.iteration + 1, state: 'FIXING' });
        this.submitWork(next, 'hook', result.output);
        return;
      }
    }
    // 실험을 돌리기 전이나 끊기기 전에 이미 커밋한 것도 있다
    task = s.updateTask(task.id, { headSha: await this.#c.git.head(wt) });
    s.setState(task.id, 'VERIFYING');
    this.#submitVerify(task);
  }

  async #approvalReasons(task: HarnessTaskRow, changed: readonly string[]): Promise<string[]> {
    const reasons = protectedChanges(changed).map((p) => `보호 파일 ${p} 를 바꿨습니다(R2).`);
    if (changed.includes(SCOPE)) {
      const before = (await this.#c.git.show(task.worktree ?? '', task.baseSha ?? 'origin/main', SCOPE)) ?? '';
      const after = (await Bun.file(join(task.worktree ?? '', SCOPE)).exists())
        ? await Bun.file(join(task.worktree ?? '', SCOPE)).text()
        : '';
      reasons.push(...scopeChangeNeedsApproval(before, after).map((r) => `범위 대장: ${r}(R7)`));
    }
    return reasons;
  }

  /** 사람이 보호 파일 변경을 승인하거나 거절했을 때. */
  async onProtectedDecision(task: HarnessTaskRow, approved: boolean, files: readonly string[]): Promise<void> {
    if (task.state !== 'AWAITING_APPROVAL') {
      return;
    }
    if (approved) {
      await this.commit(task);
    } else {
      const next = this.#c.store.updateTask(task.id, { approvalId: null, state: 'FIXING' });
      this.submitWork(next, 'rejected', files.join('\n'));
    }
  }

  /** 검증 차례(H_VERIFY 처리기). */
  async verify(job: Job, ctx: JobContext): Promise<AgentRunResult | null> {
    const input = job.input as VerifyInput;
    const s = this.#c.store;
    let task = s.task(input.taskId);
    if (TERMINAL_TASK_STATES.includes(task.state)) {
      return null;
    }
    try {
      const { report, run } = await verifyTask(this.#c, task, job, ctx);
      task = s.task(task.id);
      if (TERMINAL_TASK_STATES.includes(task.state)) {
        return run; // 검증하는 사이 사람이 취소했다
      }
      if (report === null) {
        this.#escalate(task, '검증 에이전트가 보고서(file_report) 없이 끝났습니다.');
      } else if (report.verdict === 'pass' && task.headSha === task.baseSha) {
        await this.#conclude(task);
      } else if (report.verdict === 'pass') {
        void this.publish(task).catch((e: unknown) => this.#fail(s.task(task.id), `PR 을 올리지 못했습니다: ${(e as Error).message}`));
      } else if (task.iteration >= MAX_FIX_ROUNDS) {
        this.#escalate(task, `검증을 ${MAX_FIX_ROUNDS + 1}번 넘지 못했습니다. 마지막 보고: ${report.summary}`);
      } else {
        const next = s.updateTask(task.id, { iteration: task.iteration + 1, state: 'FIXING' });
        this.submitWork(next, 'fix');
      }
      return run;
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submitVerify(s.task(task.id));
      } else if (!ctx.signal.aborted) {
        this.#fail(s.task(task.id), `검증 실행 실패: ${(e as Error).message}`);
      }
      throw e;
    }
  }

  /** 브랜치를 올리고 PR 을 만든 뒤, 자동 병합이 켜져 있으면 CI 를 기다려 병합한다(`publish.ts`). */
  publish(task: HarnessTaskRow): Promise<void> {
    return publishTask(this.#c, task, {
      notify: (text) => this.#notify(task.projectId, text),
      escalate: (t, reason) => this.#escalate(t, reason),
      cleanup: (t) => this.#cleanup(t),
      merged: (t) => this.#c.onMerged(t),
    });
  }

  /** 앞 프로세스에서 끊긴 PR 올리기와 병합을 이어 간다. 사람이 병합하기로 한 것은 그대로 둔다. */
  resumePublish(task: HarnessTaskRow): void {
    if (task.prNumber !== null && !this.#c.store.settings(task.projectId).autoMerge) {
      return;
    }
    void this.publish(task).catch((e: unknown) =>
      this.#fail(this.#c.store.task(task.id), `PR 을 올리거나 병합하지 못했습니다: ${(e as Error).message}`),
    );
  }

  /** 파일을 바꾸지 않은 결론이 검증을 통과했다. PR 없이 끝낸다. */
  async #conclude(task: HarnessTaskRow): Promise<void> {
    const done = this.#c.store.setState(task.id, 'CONCLUDED');
    this.#c.onMerged(done);
    await this.#cleanup(done);
    this.#notify(
      task.projectId,
      `작업 #${task.id}「${task.title}」은 파일을 바꾸지 않았고, 결론이 검증을 통과했습니다. 제출 요약: ${(task.submission as Submission | null)?.summary ?? ''}`,
    );
  }

  async #cleanup(task: HarnessTaskRow): Promise<void> {
    if (task.worktree === null) {
      return;
    }
    try {
      // git 에 없는 원시 결과를 먼저 옮긴다. 옮기지 못하면 작업 트리를 남긴다
      this.#c.store.updateTask(task.id, { kept: await keepResults(this.#c, task) });
      await this.#c.git.removeWorktree(this.#c.projects.requireFolder(task.projectId).root, task.worktree);
    } catch (e) {
      log.warn(`작업 #${task.id} 의 작업 트리를 치우지 못했습니다: ${(e as Error).message}`);
    }
  }

  #fail(task: HarnessTaskRow, reason: string): void {
    this.#c.store.setState(task.id, 'FAILED', reason);
    this.#notify(task.projectId, `작업 #${task.id}「${task.title}」이 실패했습니다: ${reason}`);
  }

  #escalate(task: HarnessTaskRow, reason: string): void {
    this.#c.store.setState(task.id, 'ESCALATED', reason);
    const issues = this.#c.store.latestReport(task.id, task.iteration)?.issues ?? [];
    this.#c.store.addApproval({
      projectId: task.projectId,
      taskId: task.id,
      kind: 'dispute',
      title: `「${task.title}」의 결과를 어떻게 할지 정해 주세요`,
      reason,
      proposal: issues.length === 0 ? '' : `검증에서 나온 문제:\n${issuesText(issues)}`,
      claims: task.claims,
      options: [
        { label: '새로 다시 하기', effect: '이 결과는 쓰지 않고, 검증 의견을 반영한 새 작업으로 다시 합니다.' },
        { label: '이 결과 버리기', effect: '이 결과는 쓰지 않고 다른 일로 넘어갑니다.' },
      ],
    });
    this.#notify(task.projectId, `작업 #${task.id}「${task.title}」은 사람 판단이 필요합니다: ${reason}`);
  }

  /** 사람이 취소. 줄에 있거나 도는 이 작업의 차례를 멈춘다. 작업 트리는 남겨 둔다(들여다볼 수 있게). */
  cancel(task: HarnessTaskRow): void {
    this.#c.store.setState(task.id, 'CANCELLED', '사람이 취소했습니다.');
    const active = this.#c.jobStore.list({ scope: String(task.projectId), kinds: ['H_WORK', 'H_VERIFY'], statuses: ['QUEUED', 'RUNNING'] });
    for (const job of active) {
      if ((job.input as { taskId?: number }).taskId === task.id) {
        this.#c.queue.abort(job.id);
      }
    }
    this.#parked(task.projectId);
  }
}
