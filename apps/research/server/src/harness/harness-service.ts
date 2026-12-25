import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import { UsageLimitError } from '@forgestead/agent-core/claude/types.ts';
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
  type RoleModels,
  ROLES,
  TERMINAL_TASK_STATES,
} from '../api/harness.ts';
import { CHAT_KINDS } from '../api/research.ts';
import type { HarnessRoundRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import { insideRoot } from '../project/paths.ts';
import { agentGuide, type HarnessContext, mainSnapshot, runAgent } from './agent-run.ts';
import { AuditService } from './audit.ts';
import type { AuditStore } from './audit-store.ts';
import { decisionLines } from './decisions.ts';
import { executorFrom } from './executor.ts';
import { claimsProblem, judgeCriteria, targetClaims } from './goal.ts';
import { hasGovernance } from './governance.ts';
import { chatExcerpt, type HandoffStore } from './handoff.ts';
import { type HarnessToolHost, refusingHost } from './harness-tools.ts';
import { ResearchLoop } from './loop.ts';
import { BUDGET_SPENT, MANAGER_FAILED, NEW_CHAT } from './messages.ts';
import { systemPrompt } from './prompts.ts';
import type { RoundStore } from './round-store.ts';
import { TaskFlow } from './task-flow.ts';
import { approvalView, taskLine } from './views.ts';

interface ManagerInput {
  readonly projectId: number;
  readonly prompt: string;
  /** 자동 진행이 부른 차례면 그 바퀴. */
  readonly roundId?: number;
}

const NOTICE_HEAD = '[플랫폼 알림]';
/** 스스로 도는 한 바퀴에 맡기는 작업의 최대 수. */
const TASKS_PER_ROUND = 2;
/** 이보다 오래 말이 없었으면 Manager 세션을 잇지 않고, 기록에서 지금 상태를 읽어 새로 시작한다. */
const STALE_SESSION_MS = 3 * 86_400_000;
const DECISIONS_SHOWN = 12;

/**
 * 연구 하네스의 바깥 입구: Manager 대화, 승인, 작업 취소, 설정, 화면 조회. 작업 하나의 흐름은 {@link TaskFlow} 가 한다.
 */
export class HarnessService {
  readonly #c: HarnessContext;
  readonly #handoffs: HandoffStore;
  readonly #rounds: RoundStore;
  readonly flow: TaskFlow;
  /** 스스로 도는 흐름. */
  readonly loop: ResearchLoop;
  /** 두 주마다의 점검과 관문의 확인 자료. */
  readonly audits: AuditService;

  constructor(
    c: HarnessContext,
    handoffs: HandoffStore,
    rounds: RoundStore,
    audits: AuditStore,
    pace: Pick<AutoGate, 'hold'>,
    now?: () => number,
  ) {
    this.#c = c;
    this.#handoffs = handoffs;
    this.#rounds = rounds;
    this.flow = new TaskFlow(
      c,
      (projectId, text) => this.notifyManager(projectId, text),
      (projectId) => this.loop.touched(projectId),
    );
    this.loop = new ResearchLoop({
      c,
      rounds,
      choose: (projectId, round) => this.#choose(projectId, round),
      wake: (projectId) => this.flow.wake(projectId),
      ask: (projectId, ask) => this.audits.prepare(c.store.addApproval({ projectId, taskId: null, kind: 'result', ...ask })),
      ...(now === undefined ? {} : { now }),
      pace,
    });
    this.audits = new AuditService(c, audits, rounds, this.loop, now);
    // 사람이 말을 건 차례는 측정 실험이 돌아도 기다리게 하지 않는다
    c.queue.handle('H_MANAGER', (job, ctx) =>
      c.gate.run(ctx, !(job.input as ManagerInput).prompt.startsWith(NOTICE_HEAD), () => this.#manager(job, ctx)),
    );
    c.queue.handle('H_WORK', (job, ctx) => c.gate.run(ctx, false, () => this.flow.work(job, ctx)));
    c.queue.handle('H_VERIFY', (job, ctx) => c.gate.run(ctx, false, () => this.flow.verify(job, ctx)));
  }

  /** 기동 정리: 앞 프로세스에서 끊긴 차례는 그 자리에서 이어 가고, PR 을 올린 작업은 CI 기다리기를 다시 한다. */
  recover(): void {
    this.#c.runs.closeStale();
    const projects = new Set<number>();
    for (const task of this.#c.store.openTasks()) {
      if (task.state === 'PUBLISHING') {
        this.flow.resumePublish(task);
      } else if (!this.#c.projects.isClosed(task.projectId)) {
        this.flow.recover(task);
        projects.add(task.projectId);
      }
    }
    for (const { id } of this.#c.projects.list().filter((p) => p.closed === null)) {
      this.audits.recover(id);
    }
    for (const id of projects) {
      if (this.loop.mode(id) !== 'PAUSED') {
        this.flow.wake(id);
      }
    }
    this.loop.recover();
  }

  /** 다시 연 연구: 닫을 때 끊긴 것을 그 자리에서 잇는다. 닫아서 끊긴 것은 되풀이해 끊긴 횟수에 넣지 않는다. */
  resume(projectId: number): void {
    this.loop.clean(projectId);
    for (const task of this.#c.store.openTasks().filter((t) => t.projectId === projectId && t.state !== 'PUBLISHING')) {
      this.flow.recover(this.#c.store.updateTask(task.id, { restarts: 0 }));
    }
    if (this.loop.mode(projectId) !== 'PAUSED') {
      this.flow.wake(projectId);
    }
    this.audits.recover(projectId);
  }

  /** 서버를 끄기 직전. 끊기는 작업을 취소로 적지 않는다. */
  close(): void {
    this.flow.close();
    this.audits.close();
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
      models: settings.models ?? {},
      budgetLeft: settings.budgetLeft,
      managerBusy: busy,
    };
  }

  updateSettings(projectId: number, patch: { autoMerge?: boolean; executor?: string; models?: RoleModels }): HarnessStatusView {
    if (patch.executor !== undefined) {
      executorFrom(patch.executor); // 꼴이 틀리면 던진다
    }
    this.#c.store.updateSettings(projectId, {
      ...(patch.autoMerge === undefined ? {} : { autoMerge: patch.autoMerge }),
      ...(patch.executor === undefined ? {} : { executor: patch.executor }),
      ...(patch.models === undefined ? {} : { models: cleanModels(patch.models) }),
    });
    return this.status(projectId);
  }

  #requireReady(projectId: number): string {
    this.#c.projects.requireOpen(projectId);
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

  /**
   * 대화의 답이 끝났다. 그 답이 남긴 할 일을 진행 에이전트에게 넘긴다(대화의 최근 차례를 함께). 답이 실패했으면 넘기지 않는다.
   */
  onChatEnded(job: Job): void {
    const waiting = this.#handoffs.ofJob(job.id);
    if (waiting === null) {
      return;
    }
    if (job.status !== 'DONE') {
      this.#handoffs.decide(waiting.id, { state: 'KEPT' });
      return;
    }
    const text = `${waiting.title}\n\n${waiting.brief}`;
    this.#handoffs.decide(waiting.id, { state: 'SENT', sentText: text });
    const sent = this.say(waiting.projectId, text, this.#excerpt(waiting.projectId, sessionOf(job)));
    this.#handoffs.linkMessage(waiting.id, sent.message.id);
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

  /** 자동 진행의 다음 일 고르기. 앞 바퀴 뒤에 생긴 알림을 함께 준다. */
  #choose(projectId: number, round: HarnessRoundRow): Job {
    const s = this.#c.store;
    const messages = s.messages(projectId, 40);
    const said = messages.findLastIndex((m) => m.author === 'manager');
    const news = messages
      .slice(said + 1)
      .filter((m) => m.author === 'system')
      .map((m) => `- ${m.text}`);
    const { dailyRounds } = s.settings(projectId);
    const prompt = [
      `${NOTICE_HEAD} 자동 진행 ${round.no}번째 바퀴다(하루 ${dailyRounds}번까지). 핵심 주장을 향해 지금 가장 값진 한 걸음을 고른다.`,
      `그동안 있었던 일:\n${news.length === 0 ? '- 없음' : news.join('\n')}`,
      '플랫폼 상태의 주장별 현황을 보고 다음 일을 assign_task 로 맡기거나, 사람이 정해야 하면 request_approval 로 묻는다.',
      '끝에는 무엇을 왜 골랐는지 연구자가 읽을 두세 문장으로 적는다. 전문 용어는 풀어 쓴다.',
    ].join('\n\n');
    return this.#submitManager(projectId, prompt, `다음 할 일 고르기(${round.no}번째)`, round.id);
  }

  #submitManager(projectId: number, prompt: string, title = prompt, roundId?: number): Job {
    const input: ManagerInput = { projectId, prompt, ...(roundId === undefined ? {} : { roundId }) };
    return this.#c.queue.submit(
      'H_MANAGER',
      String(projectId),
      `${HARNESS_JOB_LABELS.H_MANAGER}: ${title.replace(/\s+/g, ' ').slice(0, 60)}`,
      input,
    );
  }

  /**
   * 플랫폼이 알린다(작업 결과, 승인 결정). 자동 진행 중이면 다음 바퀴가 받아 이어 가고, 쉬는 중이면 적어 두기만 한다. 자동 진행을
   * 켜지 않았으면 시킨 일을 끝낼 수 있게 남은 차례 안에서 이어 판단한다.
   */
  notifyManager(projectId: number, text: string): void {
    this.#c.store.addMessage(projectId, 'system', text);
    this.loop.touched(projectId);
    if (this.loop.mode(projectId) !== 'OFF') {
      return;
    }
    if (this.#c.store.spendBudget(projectId)) {
      this.#submitManager(projectId, `${NOTICE_HEAD} ${text}`);
    } else {
      this.#c.store.addMessage(projectId, 'system', BUDGET_SPENT);
    }
  }

  /** 답하지 못했으면 그 이유를 대화에 남긴다(끝 알림을 놓쳐도 보이게). 사람이 중단한 것은 남기지 않는다. */
  async #manager(job: Job, ctx: JobContext): Promise<{ text: string; sessionId: string }> {
    const { projectId, prompt, roundId } = job.input as ManagerInput;
    const round = roundId === undefined ? null : (this.#rounds.open(projectId).find((r) => r.id === roundId) ?? null);
    try {
      return await this.#managerTurn(job, ctx, round);
    } catch (e) {
      if (e instanceof UsageLimitError && !ctx.signal.aborted) {
        this.#submitManager(projectId, prompt, job.title.replace(`${HARNESS_JOB_LABELS.H_MANAGER}: `, ''), roundId);
        throw e;
      }
      if (!ctx.signal.aborted) {
        this.#c.store.addMessage(projectId, 'system', `${MANAGER_FAILED}: ${(e as Error).message}`, job.id);
      }
      if (round !== null) {
        this.loop.failed(round);
      }
      throw e;
    }
  }

  async #managerTurn(job: Job, ctx: JobContext, round: HarnessRoundRow | null): Promise<{ text: string; sessionId: string }> {
    const { projectId, prompt } = job.input as ManagerInput;
    const root = this.#c.projects.requireFolder(projectId).root;
    const snap = await mainSnapshot(this.#c, root);
    const s = this.#c.store;
    const { managerSessionId, managerEpoch } = s.settings(projectId);
    const assigned: number[] = [];
    const reasons: string[] = [];
    let next: readonly string[] = [];
    const host: HarnessToolHost = {
      ...refusingHost('Manager는 쓸 수 없는 도구입니다.'),
      assignTask: (a) => {
        if (a.approvalId !== null) {
          const approval = s.approval(a.approvalId);
          if (approval.projectId !== projectId || approval.state !== 'APPROVED') {
            throw new Error(`승인 #${a.approvalId}은 이 프로젝트에서 승인된 요청이 아닙니다.`);
          }
        }
        if (round !== null && assigned.length >= TASKS_PER_ROUND) {
          throw new Error(`한 바퀴에는 작업을 ${TASKS_PER_ROUND}개까지만 맡깁니다. 나머지는 next에 적어 다음 바퀴에 하세요.`);
        }
        const problem =
          claimsProblem(snap, a.claims, a.approvalId === null ? null : s.approval(a.approvalId).kind) ??
          (a.approvalId === null ? this.loop.stuck.blockedReason(projectId, targetClaims(snap, a.claims)) : null) ??
          this.#c.comments.problem(projectId, a.comments, `${a.title}\n${a.goal}`);
        if (problem !== null) {
          throw new Error(problem);
        }
        const { reason, next: then, comments, ...input } = a;
        const task = s.createTask({ projectId, ...input });
        this.#c.comments.link(projectId, comments, task.id);
        assigned.push(task.id);
        reasons.push(reason);
        next = then;
        return `작업 #${task.id}을 ${a.role}에게 맡겼습니다. 끝나면 검증을 거쳐 알려 줍니다.`;
      },
      requestApproval: (a) => {
        if (a.replaces !== null) {
          this.#c.decisions.requireReplaceable(projectId, a.replaces, true);
        }
        const row = s.addApproval({ projectId, taskId: null, ...a });
        this.audits.prepare(row);
        s.addMessage(projectId, 'system', `승인 요청 #${row.id}(${row.kind}): ${row.title}`);
        return `승인 요청 #${row.id}을 올렸습니다. 연구자가 결정하면 알려 줍니다.`;
      },
      noteFollowup: (a) => {
        const row = s.addFollowup(projectId, null, a.title, a.reason);
        return `후속 후보 #${row.id}로 남겼습니다.`;
      },
      recordDecision: (a) => {
        if (a.replaces !== null) {
          this.#c.decisions.requireReplaceable(projectId, a.replaces);
        }
        const row = this.#c.decisions.add(projectId, { ...a, source: 'manager', jobId: job.id });
        return `결정 ${row.id}로 남겼습니다.`;
      },
      findPapers: (q) => this.#c.findPapers(projectId, q),
      findRecords: (q) => this.#c.findRecords(projectId, q),
    };
    const context = await this.#managerContext(projectId, snap);
    const result = await runAgent(this.#c, ctx, {
      role: 'manager',
      projectId,
      cwd: root,
      prompt,
      appendSystemPrompt: `${systemPrompt('manager', await agentGuide(this.#c, root, 'manager'), snap)}\n\n${context}`,
      host,
      // 스스로 고르는 차례는 긴 대화를 끌고 가지 않고 기록에서 지금 상태를 읽어 새로 시작한다
      // 오래된 세션도 잇지 않는다(그 사이 바뀐 것과 섞인다)
      session: round === null && !this.#stale(projectId) ? managerSessionId : null,
      allowProtected: false,
    });
    if (round === null) {
      s.saveManagerSession(projectId, managerEpoch, result.sessionId);
    }
    s.addMessage(projectId, 'manager', result.text.trim() === '' ? '(답 없음)' : result.text, job.id);
    // 맡긴 작업은 Manager 차례가 끝난 뒤 줄에 넣는다(차례가 실패하면 시작하지 않는다)
    const tasks = assigned.map((id) => s.task(id));
    await this.loop.chosen(projectId, round, tasks, { reason: reasons.join(' '), next }, snap);
    for (const task of tasks) {
      this.flow.submitWork(task, 'start');
    }
    return result;
  }

  /** Manager 가 마지막으로 말한 지 오래됐다. */
  #stale(projectId: number): boolean {
    const last = this.#c.store.messages(projectId, 100).findLast((m) => m.author === 'manager');
    return last !== undefined && Date.now() - last.createdAt > STALE_SESSION_MS;
  }

  /** Manager 가 매 차례 아는 것: 열린 작업, 기다리는 승인, 유효한 결정, 원고와 투고 일정. */
  async #managerContext(projectId: number, snap: GovernanceView): Promise<string> {
    const tasks = this.#c.store.tasks(projectId, 30);
    const open = tasks.filter((t) => !TERMINAL_TASK_STATES.includes(t.state));
    const recent = tasks.filter((t) => TERMINAL_TASK_STATES.includes(t.state)).slice(0, 8);
    const pending = this.#c.store.approvals(projectId, 30).filter((a) => a.state === 'PENDING');
    const decisions = this.#c.decisions.valid(projectId).slice(0, DECISIONS_SHOWN);
    return [
      '<플랫폼 상태>',
      this.loop.mode(projectId) === 'PAUSED' ? '연구자가 일시정지했다. 맡긴 작업은 재개한 뒤에 시작한다.' : '',
      this.loop.brief(projectId, snap),
      `유효한 결정(최근 것부터, 나머지는 find_records):\n${decisions.length === 0 ? '- 없음' : decisions.map(decisionLines).join('\n')}`,
      await this.#c.paperNote(projectId),
      behindNote(await this.#c.git.notPulled(this.#c.projects.requireFolder(projectId).root)),
      `열린 작업:\n${open.length === 0 ? '- 없음' : open.map(taskLine).join('\n')}`,
      `최근 끝난 작업:\n${recent.length === 0 ? '- 없음' : recent.map(taskLine).join('\n')}`,
      `기다리는 승인:\n${pending.length === 0 ? '- 없음' : pending.map((a) => `- #${a.id} ${a.kind}: ${a.title}`).join('\n')}`,
      '</플랫폼 상태>',
    ]
      .filter((l) => l !== '')
      .join('\n');
  }

  /** 사람의 승인 결정. 에이전트 도구에는 이 길이 없다(R2). */
  async decide(approvalId: number, approved: boolean, comment: string | null, choice: number | null = null): Promise<ApprovalView> {
    const s = this.#c.store;
    const options = s.approval(approvalId).options ?? [];
    const picked = options[choice ?? -1];
    if (approved && options.length > 0 && picked === undefined) {
      throw new InputError('선택지 가운데 하나를 골라 주세요.');
    }
    const row = s.decideApproval(
      approvalId,
      approved,
      comment?.trim() === '' ? null : (comment?.trim() ?? null),
      picked === undefined || !approved ? null : choice,
    );
    this.#c.decisions.fromApproval(row);
    const verdict = !approved ? '거절' : picked === undefined ? '승인' : `「${picked.label}」로 결정`;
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
        `승인 요청 #${row.id}「${row.title}」을 연구자가 ${verdict}했습니다.${row.comment === null ? '' : ` 연구자의 말: ${row.comment}`}${picked === undefined ? '' : ` 뜻: ${picked.effect}`}${row.kind === 'audit' ? `\n점검 내용:\n${row.proposal}` : ''}${approved && picked === undefined ? ` 이 변경을 하는 작업은 assign_task의 approvalId에 ${row.id}을 넣어 맡기세요.` : ''}`,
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

  /** 그 주장들을 판정할 확정된 기준. 하나라도 기준이 없거나 이은 주장이 없으면 빈 목록. */
  async criteria(projectId: number, claims: readonly string[]): Promise<string[]> {
    const judge = judgeCriteria(await this.governance(projectId), claims);
    return judge.claims.length === 0 || judge.missing.length > 0 ? [] : judge.criteria;
  }
}

/** 대화 작업의 세션(끝나지 않았으면 null). */
function sessionOf(job: Job | null): string | null {
  const id = (job?.result as { sessionId?: unknown } | null | undefined)?.sessionId;
  return typeof id === 'string' ? id : null;
}

/** 역할별 모델. 빈 값은 기본 모델로 되돌린다. */
function cleanModels(models: RoleModels): RoleModels {
  const out: Partial<Record<keyof RoleModels, string>> = {};
  for (const role of ROLES) {
    const name = models[role]?.trim() ?? '';
    if (name !== '' && !/^[A-Za-z0-9._[\]-]{1,60}$/.test(name)) {
      throw new InputError(`모델 이름을 확인해 주세요: ${name}`);
    }
    if (name !== '') {
      out[role] = name;
    }
  }
  return out;
}

const BEHIND_SHOWN = 30;

/** Manager 는 연구 폴더에서 읽는다. 받지 않은 main 의 파일은 옛 판이므로 그렇게 알린다. */
function behindNote(files: readonly string[]): string {
  return files.length === 0
    ? ''
    : `연구 폴더에 아직 받지 않은 main 의 변경이 있다. 아래 파일은 이 폴더의 것이 옛 판이니 내용을 그대로 믿지 말고, 확인이 필요하면 작업으로 맡긴다(작업자는 main 의 파일을 읽는다):\n${files
        .slice(0, BEHIND_SHOWN)
        .map((f) => `- ${f}`)
        .join('\n')}${files.length > BEHIND_SHOWN ? `\n- 그 밖 ${files.length - BEHIND_SHOWN}개` : ''}`;
}
