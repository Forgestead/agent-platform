import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import {
  type ApprovalView,
  type FileNode,
  type GovernanceView,
  HARNESS_JOB_LABELS,
  type HarnessStatusView,
  type ManagerMessageView,
  TERMINAL_TASK_STATES,
} from '../api/harness.ts';
import { CHAT_KINDS } from '../api/research.ts';
import { ConflictError } from '../errors.ts';
import { insideRoot } from '../project/paths.ts';
import { agentGuide, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { executorFrom } from './executor.ts';
import { claimsProblem } from './goal.ts';
import { hasGovernance } from './governance.ts';
import { chatExcerpt, type HandoffStore } from './handoff.ts';
import { type HarnessToolHost, refusingHost } from './harness-tools.ts';
import { BUDGET_SPENT, MANAGER_FAILED, NEW_CHAT } from './messages.ts';
import { systemPrompt } from './prompts.ts';
import { TaskFlow } from './task-flow.ts';
import { approvalView, taskLine } from './views.ts';

interface ManagerInput {
  readonly projectId: number;
  readonly prompt: string;
}

const NOTICE_HEAD = '[플랫폼 알림]';
/** 화면 파일 목록에서 숨기는 이름. */
const HIDDEN = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', '.DS_Store', '.idea', '.gradle', 'build', '.pytest_cache']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/**
 * 연구 하네스의 바깥 입구: Manager 대화, 승인, 작업 취소, 설정, 화면 조회. 작업 하나의 흐름은 {@link TaskFlow} 가 한다.
 */
export class HarnessService {
  readonly #c: HarnessContext;
  readonly #handoffs: HandoffStore;
  readonly flow: TaskFlow;

  constructor(c: HarnessContext, handoffs: HandoffStore) {
    this.#c = c;
    this.#handoffs = handoffs;
    this.flow = new TaskFlow(c, (projectId, text) => this.notifyManager(projectId, text));
    // 사람이 말을 건 차례는 측정 실험이 돌아도 기다리게 하지 않는다
    c.queue.handle('H_MANAGER', (job, ctx) =>
      c.gate.run(ctx, !(job.input as ManagerInput).prompt.startsWith(NOTICE_HEAD), () => this.#manager(job, ctx)),
    );
    c.queue.handle('H_WORK', (job, ctx) => c.gate.run(ctx, false, () => this.flow.work(job, ctx)));
    c.queue.handle('H_VERIFY', (job, ctx) => c.gate.run(ctx, false, () => this.flow.verify(job, ctx)));
  }

  /** 기동 정리: 앞 프로세스에서 Claude 차례가 끊긴 작업은 실패로, PR 을 올린 작업은 CI 기다리기를 다시 한다. */
  recover(): void {
    this.#c.runs.closeStale();
    for (const task of this.#c.store.openTasks()) {
      if (task.state === 'PUBLISHING' && task.prNumber !== null) {
        void this.flow.publish(task).catch((e: unknown) => log.warn(`작업 #${task.id} 병합 재개 실패: ${(e as Error).message}`));
      } else if (task.state !== 'AWAITING_APPROVAL' && task.state !== 'QUEUED') {
        this.#c.store.setState(task.id, 'FAILED', '서버를 다시 시작해 끊겼습니다. 다시 맡겨 주세요.');
      } else if (task.state === 'QUEUED' && !this.#hasJob(task.projectId, task.id)) {
        this.flow.submitWork(task, 'start');
      }
    }
  }

  #hasJob(projectId: number, taskId: number): boolean {
    return this.#c.jobStore
      .list({ scope: String(projectId), kinds: ['H_WORK', 'H_VERIFY'], statuses: ['QUEUED', 'RUNNING'] })
      .some((j) => (j.input as { taskId?: number }).taskId === taskId);
  }

  status(projectId: number): HarnessStatusView {
    const project = this.#c.projects.get(projectId);
    const settings = this.#c.store.settings(projectId);
    const governance = hasGovernance(project.root);
    const busy = this.#c.jobStore.list({ scope: String(projectId), kinds: ['H_MANAGER'], statuses: ['QUEUED', 'RUNNING'] }).length > 0;
    return {
      enabled: settings.enabled && governance,
      governance,
      reason: governance
        ? null
        : '이 폴더에 연구 기준 문서(governance/charter.md)가 없습니다. 방향 잡기로 기준 문서를 만들면 에이전트를 쓸 수 있습니다.',
      autoMerge: settings.autoMerge,
      executor: settings.executor,
      budgetLeft: settings.budgetLeft,
      managerBusy: busy,
    };
  }

  updateSettings(projectId: number, patch: { autoMerge?: boolean; executor?: string }): HarnessStatusView {
    if (patch.executor !== undefined) {
      executorFrom(patch.executor); // 꼴이 틀리면 던진다
    }
    this.#c.store.updateSettings(projectId, {
      ...(patch.autoMerge === undefined ? {} : { autoMerge: patch.autoMerge }),
      ...(patch.executor === undefined ? {} : { executor: patch.executor }),
    });
    return this.status(projectId);
  }

  #requireReady(projectId: number): string {
    const st = this.status(projectId);
    if (!st.governance) {
      throw new InputError(st.reason ?? '하네스를 쓸 수 없습니다.');
    }
    return this.#c.projects.requireFolder(projectId).root;
  }

  /**
   * 사람이 Manager 에게 말한다. 스스로 이어 갈 차례를 다시 채운다. `background` 는 함께 넘기는 자료(앞선 대화)로, 대화
   * 기록에는 남기지 않는다.
   */
  say(projectId: number, text: string, background = ''): { message: ManagerMessageView; job: Job } {
    const clean = this.#checkText(projectId, text);
    const message = this.#c.store.addMessage(projectId, 'user', clean);
    this.#c.store.refillBudget(projectId);
    return { message, job: this.#submitManager(projectId, background === '' ? clean : `${clean}\n\n${background}`, clean) };
  }

  #checkText(projectId: number, text: string): string {
    this.#requireReady(projectId);
    const clean = text.trim();
    if (clean === '') {
      throw new InputError('메시지를 적어 주세요.');
    }
    return clean;
  }

  /** 입력 칸의 「연구팀에 맡기기」: 지금 대화 세션의 최근 차례를 함께 넘긴다. */
  handOff(projectId: number, text: string): { message: ManagerMessageView; job: Job } {
    return this.say(projectId, text, this.#excerpt(projectId, this.#c.projects.get(projectId).chatSessionId));
  }

  /** 제안 카드의 「맡기기」. 그 제안을 낸 대화의 차례를 함께 넘기고, 한 제안은 한 번만 맡긴다. */
  acceptHandoff(projectId: number, handoffId: number, text: string): { message: ManagerMessageView; job: Job } {
    const clean = this.#checkText(projectId, text);
    const { jobId } = this.#handoffs.decide(handoffId, { state: 'SENT', sentText: clean });
    const sent = this.say(projectId, clean, this.#excerpt(projectId, sessionOf(this.#c.jobStore.find(jobId))));
    this.#handoffs.linkMessage(handoffId, sent.message.id);
    return sent;
  }

  /** 그 대화 세션의 끝난 차례. */
  #excerpt(projectId: number, sessionId: string | null): string {
    if (sessionId === null) {
      return '';
    }
    const jobs = this.#c.jobStore.list({ scope: String(projectId), kinds: CHAT_KINDS, statuses: ['DONE'], limit: 50 });
    return chatExcerpt(
      jobs
        .filter((j) => sessionOf(j) === sessionId)
        .reverse()
        .map((j) => ({
          message: (j.input as { message?: string }).message ?? '',
          answer: (j.result as { text?: string } | null)?.text ?? '',
        })),
    );
  }

  /** 새 대화: 다음부터 Manager 가 새 세션으로 시작한다. */
  resetManager(projectId: number): void {
    this.#c.store.resetManager(projectId);
    this.#c.store.addMessage(projectId, 'system', NEW_CHAT);
  }

  #submitManager(projectId: number, prompt: string, title = prompt): Job {
    const input: ManagerInput = { projectId, prompt };
    return this.#c.queue.submit(
      'H_MANAGER',
      String(projectId),
      `${HARNESS_JOB_LABELS.H_MANAGER}: ${title.replace(/\s+/g, ' ').slice(0, 60)}`,
      input,
    );
  }

  /** 플랫폼이 Manager 에게 알린다(작업 결과, 승인 결정). 남은 차례가 있으면 Manager 가 이어서 판단한다. */
  notifyManager(projectId: number, text: string): void {
    this.#c.store.addMessage(projectId, 'system', text);
    if (this.#c.store.spendBudget(projectId)) {
      this.#submitManager(projectId, `${NOTICE_HEAD} ${text}`);
    } else {
      this.#c.store.addMessage(projectId, 'system', BUDGET_SPENT);
    }
  }

  /** 답하지 못했으면 그 이유를 대화에 남긴다(끝 알림을 놓쳐도 보이게). 사람이 중단한 것은 남기지 않는다. */
  async #manager(job: Job, ctx: JobContext): Promise<{ text: string; sessionId: string }> {
    try {
      return await this.#managerTurn(job, ctx);
    } catch (e) {
      if (!ctx.signal.aborted) {
        const { projectId } = job.input as ManagerInput;
        this.#c.store.addMessage(projectId, 'system', `${MANAGER_FAILED}: ${(e as Error).message}`, job.id);
      }
      throw e;
    }
  }

  async #managerTurn(job: Job, ctx: JobContext): Promise<{ text: string; sessionId: string }> {
    const { projectId, prompt } = job.input as ManagerInput;
    const root = this.#c.projects.requireFolder(projectId).root;
    const snap = await mainSnapshot(this.#c, root);
    const s = this.#c.store;
    const { managerSessionId, managerEpoch } = s.settings(projectId);
    const assigned: number[] = [];
    const host: HarnessToolHost = {
      ...refusingHost('Manager는 쓸 수 없는 도구입니다.'),
      assignTask: (a) => {
        if (a.approvalId !== null) {
          const approval = s.approval(a.approvalId);
          if (approval.projectId !== projectId || approval.state !== 'APPROVED') {
            throw new Error(`승인 #${a.approvalId}은 이 프로젝트에서 승인된 요청이 아닙니다.`);
          }
        }
        const problem = claimsProblem(snap, a.claims, a.approvalId === null ? null : s.approval(a.approvalId).kind);
        if (problem !== null) {
          throw new Error(problem);
        }
        const task = s.createTask({ projectId, ...a });
        assigned.push(task.id);
        return `작업 #${task.id}을 ${a.role}에게 맡겼습니다. 끝나면 검증을 거쳐 알려 줍니다.`;
      },
      requestApproval: (a) => {
        const row = s.addApproval({ projectId, taskId: null, ...a });
        s.addMessage(projectId, 'system', `승인 요청 #${row.id}(${row.kind}): ${row.title}`);
        return `승인 요청 #${row.id}을 올렸습니다. 연구자가 결정하면 알려 줍니다.`;
      },
      noteFollowup: (a) => {
        const row = s.addFollowup(projectId, null, a.title, a.reason);
        return `후속 후보 #${row.id}로 남겼습니다.`;
      },
      findPapers: (q) => this.#c.findPapers(projectId, q),
    };
    const context = this.#managerContext(projectId);
    const result = await runAgent(this.#c, ctx, {
      role: 'manager',
      projectId,
      cwd: root,
      prompt,
      appendSystemPrompt: `${systemPrompt('manager', await agentGuide(this.#c, root, 'manager'), snap)}\n\n${context}`,
      host,
      session: managerSessionId,
      allowProtected: false,
    });
    s.saveManagerSession(projectId, managerEpoch, result.sessionId);
    s.addMessage(projectId, 'manager', result.text.trim() === '' ? '(답 없음)' : result.text, job.id);
    // 맡긴 작업은 Manager 차례가 끝난 뒤 줄에 넣는다(차례가 실패하면 시작하지 않는다)
    for (const id of assigned) {
      this.flow.submitWork(s.task(id), 'start');
    }
    return result;
  }

  /** Manager 가 매 차례 아는 것: 열린 작업, 기다리는 승인. */
  #managerContext(projectId: number): string {
    const tasks = this.#c.store.tasks(projectId, 30);
    const open = tasks.filter((t) => !TERMINAL_TASK_STATES.includes(t.state));
    const recent = tasks.filter((t) => TERMINAL_TASK_STATES.includes(t.state)).slice(0, 8);
    const pending = this.#c.store.approvals(projectId, 30).filter((a) => a.state === 'PENDING');
    return [
      '<플랫폼 상태>',
      `열린 작업:\n${open.length === 0 ? '- 없음' : open.map(taskLine).join('\n')}`,
      `최근 끝난 작업:\n${recent.length === 0 ? '- 없음' : recent.map(taskLine).join('\n')}`,
      `기다리는 승인:\n${pending.length === 0 ? '- 없음' : pending.map((a) => `- #${a.id} ${a.kind}: ${a.title}`).join('\n')}`,
      '</플랫폼 상태>',
    ].join('\n');
  }

  /** 사람의 승인 결정. 에이전트 도구에는 이 길이 없다(R2). */
  async decide(approvalId: number, approved: boolean, comment: string | null): Promise<ApprovalView> {
    const s = this.#c.store;
    const row = s.decideApproval(approvalId, approved, comment?.trim() === '' ? null : (comment?.trim() ?? null));
    const verdict = approved ? '승인' : '거절';
    if (row.kind === 'protected-change' && row.taskId !== null) {
      const task = s.task(row.taskId);
      s.addMessage(
        row.projectId,
        'system',
        `작업 #${task.id}의 보호 파일 변경을 연구자가 ${verdict}했습니다.${row.comment === null ? '' : ` 말: ${row.comment}`}`,
      );
      const files = row.proposal
        .split('\n')
        .filter((l) => l.startsWith('- '))
        .map((l) => l.slice(2));
      await this.flow.onProtectedDecision(task, approved, files);
    } else {
      s.refillBudget(row.projectId);
      this.notifyManager(
        row.projectId,
        `승인 요청 #${row.id}「${row.title}」을 연구자가 ${verdict}했습니다.${row.comment === null ? '' : ` 연구자의 말: ${row.comment}`}${approved ? `이 변경을 하는 작업은 assign_task의 approvalId에 ${row.id}을 넣어 맡기세요.` : ''}`,
      );
    }
    return approvalView(row);
  }

  cancelTask(taskId: number): void {
    const task = this.#c.store.task(taskId);
    if (TERMINAL_TASK_STATES.includes(task.state)) {
      throw new ConflictError('이미 끝난 작업입니다.');
    }
    this.flow.cancel(task);
  }

  async governance(projectId: number): Promise<GovernanceView> {
    const project = this.#c.projects.get(projectId);
    if (project.root === null) {
      return { present: false, charter: [], evidence: [], scope: [], criteria: [], rules: [], profiles: [] };
    }
    return mainSnapshot(this.#c, project.root);
  }

  // ── 화면의 파일 목록과 보기(연구 폴더 본체, 읽기만)

  files(projectId: number, dir: string): FileNode[] {
    const root = this.#c.projects.requireFolder(projectId).root;
    const abs = this.#inside(root, dir);
    const base = realPath(root);
    return readdirSync(abs, { withFileTypes: true })
      .filter((d) => !HIDDEN.has(d.name))
      .map((d) => {
        const path = relative(base, join(abs, d.name)).split(sep).join('/');
        const isDir = d.isDirectory();
        return { name: d.name, path, dir: isDir, size: isDir ? null : statSync(join(abs, d.name)).size };
      })
      .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
  }

  file(projectId: number, path: string): { path: string; text: string | null; size: number; binary: boolean } {
    const root = this.#c.projects.requireFolder(projectId).root;
    const abs = this.#inside(root, path);
    const size = statSync(abs).size;
    if (size > MAX_FILE_BYTES) {
      return { path, text: null, size, binary: false };
    }
    const buf = readFileSync(abs);
    const binary = buf.subarray(0, 8000).includes(0);
    return { path, text: binary ? null : buf.toString('utf8'), size, binary };
  }

  /** 연구 폴더 안의 경로만(`..`, 절대 경로, 숨긴 폴더 거부). */
  #inside(root: string, rel: string): string {
    const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (clean.split('/').some((p) => p === '..' || HIDDEN.has(p))) {
      throw new InputError('연구 폴더 안의 경로만 볼 수 있습니다.');
    }
    // 실제 경로로 확인한다(폴더 밖을 가리키는 링크 거부).
    const abs = clean === '' ? insideRoot(root, '.') : insideRoot(root, clean);
    if (abs === null) {
      throw new InputError('연구 폴더 안의 경로만 볼 수 있습니다.');
    }
    if (!existsSync(abs)) {
      throw new InputError(`없는 경로입니다: ${clean}`);
    }
    return abs;
  }
}

/** 대화 작업의 세션(끝나지 않았으면 null). */
function sessionOf(job: Job | null): string | null {
  const id = (job?.result as { sessionId?: unknown } | null | undefined)?.sessionId;
  return typeof id === 'string' ? id : null;
}
