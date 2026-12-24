import { join } from 'node:path';

import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';

import { HARNESS_JOB_LABELS, MAX_FIX_ROUNDS, ROLE_LABELS, type Submission, TERMINAL_TASK_STATES } from '../api/harness.ts';
import type { HarnessRunRow, HarnessTaskRow } from '../db/schema.ts';
import { agentGuide, type AgentRunResult, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { SCOPE, scopeChangeNeedsApproval } from './governance.ts';
import type { HarnessToolHost } from './harness-tools.ts';
import { fixPrompt, hookPrompt, rejectedProtectedPrompt, runsDonePrompt, startPrompt, systemPrompt, verifyPrompt } from './prompts.ts';
import { publishTask } from './publish.ts';
import { protectedChanges } from './roles.ts';

/** 작업자 차례의 종류. */
export type WorkMode = 'start' | 'fix' | 'hook' | 'runs-done' | 'rejected';

export interface WorkInput {
  readonly projectId: number;
  readonly taskId: number;
  readonly mode: WorkMode;
  /** hook: 훅 출력, rejected: 되돌릴 파일 목록과 사람 말. */
  readonly note?: string;
}
export interface VerifyInput {
  readonly projectId: number;
  readonly taskId: number;
}

const DIFF_MAX = 60_000;

/**
 * 작업 하나의 흐름: 작업 트리 만들기 -> 작업자 -> 커밋(훅) -> 검증 -> (수정 -> 커밋 -> 재검증)* -> PR -> CI -> 병합.
 * 단계가 끝날 때마다 상태를 남기고, 끝(병합, 실패, 사람 판단)에는 Manager 에게 알린다.
 */
export class TaskFlow {
  readonly #c: HarnessContext;
  readonly #notify: (projectId: number, text: string) => void;

  constructor(c: HarnessContext, notify: (projectId: number, text: string) => void) {
    this.#c = c;
    this.#notify = notify;
  }

  /** 작업을 줄에 넣는다. */
  submitWork(task: HarnessTaskRow, mode: WorkMode, note?: string): Job {
    const input: WorkInput = { projectId: task.projectId, taskId: task.id, mode, ...(note === undefined ? {} : { note }) };
    return this.#c.queue.submit('H_WORK', String(task.projectId), `${ROLE_LABELS[task.role]}: #${task.id} ${task.title}`, input);
  }

  #submitVerify(task: HarnessTaskRow): Job {
    const input: VerifyInput = { projectId: task.projectId, taskId: task.id };
    return this.#c.queue.submit('H_VERIFY', String(task.projectId), `${HARNESS_JOB_LABELS.H_VERIFY}: #${task.id} ${task.title}`, input);
  }

  /** 작업자 차례(H_WORK 처리기). */
  async work(job: Job, ctx: JobContext): Promise<AgentRunResult | null> {
    const input = job.input as WorkInput;
    const s = this.#c.store;
    let task = s.task(input.taskId);
    if (TERMINAL_TASK_STATES.includes(task.state)) {
      return null;
    }
    try {
      task = await this.#prepare(task);
      s.setState(task.id, input.mode === 'start' ? 'WORKING' : 'FIXING');
      const root = this.#c.projects.requireFolder(task.projectId).root;
      let submitted: Submission | null = null;
      const toolHost = this.#workerHost(task, (sub) => {
        submitted = sub;
      });
      const prompt = this.#workPrompt(task, input);
      const result = await runAgent(this.#c, ctx, {
        role: task.role,
        projectId: task.projectId,
        cwd: task.worktree ?? root,
        prompt,
        appendSystemPrompt: systemPrompt(task.role, await agentGuide(this.#c, root, task.role), await mainSnapshot(this.#c, root)),
        host: toolHost,
        session: input.mode === 'start' ? null : task.sessionId,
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
      if (!ctx.signal.aborted) {
        this.#fail(s.task(task.id), `작업자 실행 실패: ${(e as Error).message}`);
      } else {
        s.setState(task.id, 'CANCELLED', '중단했습니다.');
      }
      throw e;
    }
  }

  #workPrompt(task: HarnessTaskRow, input: WorkInput): string {
    switch (input.mode) {
      case 'start':
        return startPrompt(task);
      case 'fix': {
        const report = this.#c.store.latestReport(task.id, task.iteration - 1);
        return report === null ? startPrompt(task) : fixPrompt(task, report);
      }
      case 'hook':
        return hookPrompt(task, input.note ?? '');
      case 'rejected':
        return rejectedProtectedPrompt(
          task,
          (input.note ?? '').split('\n').filter((l) => l !== ''),
          null,
        );
      case 'runs-done': {
        const ids = (task.submission as Submission | null)?.awaitRuns ?? [];
        return runsDonePrompt(
          task,
          ids.map((id) => this.#c.runs.statusText(id)),
        );
      }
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
    return this.#c.store.updateTask(task.id, { branch, worktree, baseSha: base, headSha: base });
  }

  #approved(task: HarnessTaskRow): boolean {
    return task.approvalId !== null && this.#c.store.approval(task.approvalId).state === 'APPROVED';
  }

  #workerHost(task: HarnessTaskRow, onSubmit: (s: Submission) => void): HarnessToolHost {
    const c = this.#c;
    const refuse = (): never => {
      throw new Error('이 역할은 쓸 수 없는 도구입니다.');
    };
    return {
      assignTask: refuse,
      requestApproval: refuse,
      noteFollowup: refuse,
      fileReport: refuse,
      findPapers: (q) => c.findPapers(task.projectId, q),
      submitWork: (sub) => {
        for (const id of sub.awaitRuns) {
          const run = c.store.run(id);
          if (run.taskId !== task.id) {
            throw new Error(`실행 ${id} 은 이 작업의 실행이 아닙니다.`);
          }
        }
        onSubmit(sub);
        return '받았습니다. 플랫폼이 커밋하고 검증에 넘깁니다. 이제 끝내면 됩니다.';
      },
      startRun: async (a) => {
        const current = c.store.task(task.id);
        if (current.worktree === null || current.branch === null) {
          throw new Error('작업 트리가 없습니다.');
        }
        const run = await c.runs.start({
          projectId: task.projectId,
          taskId: task.id,
          worktree: current.worktree,
          branch: current.branch,
          sha: current.headSha ?? current.baseSha ?? 'HEAD',
          executorSetting: c.store.settings(task.projectId).executor,
          profile: a.profile,
          params: a.params,
          push: async () => {
            // 원격 실행은 커밋된 코드로 돈다: 지금까지의 변경을 커밋해 올린다
            const committed = await c.git.commitAll(current.worktree ?? '', `agent(${task.role}): 실험 실행 전 상태 (작업 #${task.id})`);
            if (!committed.ok && (await c.git.changedFiles(current.worktree ?? '')).length > 0) {
              throw new Error(`실행 전 커밋이 규칙 검사에 막혔습니다:\n${committed.output}`);
            }
            if (committed.sha !== null) {
              c.store.updateTask(task.id, { headSha: committed.sha });
            }
            await c.git.push(current.worktree ?? '', current.branch ?? '');
          },
        });
        return `실행 ${run.id} 을 시작했습니다(${run.executor}). 결과 폴더: ${run.runDir}. 오래 걸리면 submit_work 의 awaitRuns 에 ${run.id} 을 적고 끝내세요.`;
      },
      runStatus: (a) => {
        const run = c.store.run(a.runId);
        if (run.projectId !== task.projectId) {
          throw new Error('이 프로젝트의 실행이 아닙니다.');
        }
        return c.runs.statusText(a.runId);
      },
    };
  }

  /** 실험 실행이 끝났을 때: 그것을 기다리던 작업이 모두 끝났으면 작업자를 다시 부른다. */
  onRunFinished(run: HarnessRunRow): void {
    if (run.taskId === null) {
      return;
    }
    const task = this.#c.store.task(run.taskId);
    if (task.state !== 'WAITING_RUN') {
      return;
    }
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
    if (changed.length === 0 && task.headSha === task.baseSha) {
      s.setState(task.id, 'NO_CHANGES');
      await this.#cleanup(task);
      this.#notify(
        task.projectId,
        `작업 #${task.id}「${task.title}」은 파일을 바꾸지 않고 끝났습니다. 제출 요약: ${(task.submission as Submission | null)?.summary ?? ''}`,
      );
      return;
    }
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
      task = s.updateTask(task.id, { headSha: result.sha });
    }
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
    const root = this.#c.projects.requireFolder(task.projectId).root;
    let filed = false;
    const refuse = (): never => {
      throw new Error('검증 에이전트는 쓸 수 없는 도구입니다.');
    };
    const host: HarnessToolHost = {
      assignTask: refuse,
      requestApproval: refuse,
      noteFollowup: refuse,
      submitWork: refuse,
      startRun: refuse,
      runStatus: (a) => this.#c.runs.statusText(a.runId),
      findPapers: (q) => this.#c.findPapers(task.projectId, q),
      fileReport: (r) => {
        if (filed) {
          throw new Error('보고서는 한 번만 냅니다.');
        }
        const verdict = r.verdict === 'pass' && r.issues.length > 0 ? 'fail' : r.verdict;
        s.addReport({
          taskId: task.id,
          iteration: task.iteration,
          verdict,
          summary: r.summary,
          issues: r.issues,
          rechecks: r.rechecks,
          jobId: job.id,
        });
        filed = true;
        return verdict === r.verdict ? '보고서를 받았습니다.' : '문제가 있어 fail 로 받았습니다(문제가 있으면 통과가 아닙니다).';
      },
    };
    try {
      const sub = task.submission as Submission | null;
      const result = await runAgent(this.#c, ctx, {
        role: 'verifier',
        projectId: task.projectId,
        cwd: task.worktree ?? root,
        prompt: verifyPrompt({
          task,
          submission: sub ?? { summary: '', claims: [], evidence: [], files: [], notes: '', followups: [], awaitRuns: [], responses: [] },
          diff: await this.#c.git.diff(task.worktree ?? root, task.baseSha ?? 'origin/main', task.headSha ?? 'HEAD', DIFF_MAX),
          previous: task.iteration === 0 ? null : s.latestReport(task.id, task.iteration - 1),
          runs: (sub?.awaitRuns ?? []).map((id) => this.#c.runs.statusText(id, 10)),
        }),
        appendSystemPrompt: systemPrompt('verifier', await agentGuide(this.#c, root, 'verifier'), await mainSnapshot(this.#c, root)),
        host,
        session: null,
        allowProtected: false,
      });
      task = s.task(task.id);
      const report = s.latestReport(task.id, task.iteration);
      if (report === null) {
        this.#escalate(task, '검증 에이전트가 보고서(file_report) 없이 끝났습니다.');
      } else if (report.verdict === 'pass') {
        void this.publish(task).catch((e: unknown) => this.#fail(s.task(task.id), `PR 을 올리지 못했습니다: ${(e as Error).message}`));
      } else if (task.iteration >= MAX_FIX_ROUNDS) {
        this.#escalate(task, `검증을 ${MAX_FIX_ROUNDS + 1}번 넘지 못했습니다. 마지막 보고: ${report.summary}`);
      } else {
        const next = s.updateTask(task.id, { iteration: task.iteration + 1, state: 'FIXING' });
        this.submitWork(next, 'fix');
      }
      return result;
    } catch (e) {
      if (!ctx.signal.aborted) {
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

  async #cleanup(task: HarnessTaskRow): Promise<void> {
    if (task.worktree === null) {
      return;
    }
    try {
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
  }
}
