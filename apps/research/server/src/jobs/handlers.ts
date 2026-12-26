import { forkSession } from '@anthropic-ai/claude-agent-sdk';
import { resumeOrRestart, SESSION_RESTARTED } from '@forgestead/agent-core/claude/resume.ts';
import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import type { JobContext } from '@forgestead/agent-core/jobs/queue.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { DEFAULT_ALLOWED_DOMAINS, type JobKind, type SetupKind } from '../api/research.ts';
import { blindFolder } from '../experiment/check.ts';
import { RECORDS_GUIDE } from '../harness/find-records.ts';
import { ensureDirInside } from '../project/safe-write.ts';
import { checkedComparison } from '../record/evidence.ts';
import { compareTargets } from '../reference/compare-targets.ts';
import { FIND_PAPERS, PAPERS_GUIDE } from '../reference/paper-lookup.ts';
import { claimsPrompt, directionPrompt, reclaimPrompt, redirectPrompt } from '../setup/prompts.ts';
import { CLAIM_TOOLS, createResearchServer, type ToolContext, type ToolServices } from '../tools/research-tools.ts';
import { contextPrompt } from './context-prompt.ts';
import { APP_MANAGED_DIRS, KINDS, requestFor } from './kinds.ts';
import {
  analyzePrompt,
  chatGuide,
  chatPrompt,
  claimCheckPrompt,
  type ClaimRef,
  type ComparePast,
  comparePrompt,
  discoverPrompt,
  newPapersPrompt,
  overviewPrompt,
  planPrompt,
  recheckPrompt,
  replanPrompt,
  runningGuide,
  runPrompt,
  searchPrompt,
  statusPrompt,
  verifyPrompt,
} from './prompts.ts';
import { makeRunTempDir, removeRunTempDir } from './run-temp.ts';
import { sandboxFailureHint } from './sandbox-deps.ts';
import { type GitIdentity, hostGitIdentity, writeRunGitConfig } from './shell-git.ts';
import { withModel } from './used-model.ts';

/** 세션의 갈래(fork)를 만들고 새 세션 id 를 돌려준다(실제는 SDK `forkSession`, 시험은 가짜). */
export type ForkSessionFn = (sessionId: string) => Promise<string>;

/** SDK `forkSession`: 세션 기록 파일을 새 id 로 복사한다(Claude Code 를 띄우지 않는다). */
const sdkForkSession: ForkSessionFn = async (sessionId) => (await forkSession(sessionId)).sessionId;

/** 작업 종류마다 받는 입력(job.input). */
export interface JobInputs {
  readonly OVERVIEW: { readonly projectId: number };
  /** `quiet`: 「선행연구 찾기」가 이어서 돌린 것이라 완료를 하나씩 알리지 않는다. */
  readonly ANALYZE: { readonly projectId: number; readonly referenceId: number; readonly quiet?: boolean };
  /** `onlyNew`: 아직 비교하지 않은 문헌만, 앞서 정한 비교 기준으로. */
  readonly COMPARE: { readonly projectId: number; readonly onlyNew?: boolean };
  /** 비교에서 남긴 판단을 원문과 견준다. 비교가 끝나면 문헌마다 하나씩 이어 돌아 `quiet` 다. */
  readonly VERIFY: { readonly projectId: number; readonly referenceId: number; readonly quiet: boolean };
  readonly CLAIM_CHECK: { readonly projectId: number };
  readonly SEARCH: {
    readonly projectId: number;
    readonly keywords: readonly string[];
    /** 새 논문 자동 검색이면 이 날(`YYYY-MM-DD`) 뒤에 나온 것만. */
    readonly since?: string;
    /** 「선행연구 찾기」: 키워드 대신 연구 문서에서 출발한다. */
    readonly discover?: boolean;
  };
  readonly CHAT: { readonly projectId: number; readonly message: string };
  readonly CHAT_RUN: { readonly projectId: number; readonly message: string };
  readonly EXP_PLAN: { readonly projectId: number; readonly idea?: string; readonly experimentId?: number; readonly feedback?: string };
  readonly EXP_RUN: { readonly projectId: number; readonly experimentId: number };
  readonly EXP_VERIFY: { readonly projectId: number; readonly experimentId: number };
  readonly STATUS: { readonly projectId: number };
  /** `feedback` 이 있으면 앞 결과에 연구자가 답한 것이다. */
  readonly CLAIMS: { readonly projectId: number; readonly feedback?: string };
  readonly DIRECTION: { readonly projectId: number; readonly feedback?: string };
}

/** 작업의 결과(job.result): 마지막 답 글과 세션. */
export interface JobResult {
  readonly text: string;
  readonly sessionId: string;
  readonly model: string | null;
}

export interface HandlerDeps {
  readonly services: ToolServices;
  /** 실행기(실제는 core `runClaude`, 시험은 core `fakeRunner().run`). */
  readonly run: RunClaude;
  readonly model: string | null;
  readonly effort: string | null;
  /** 연구 폴더에서 지금 도는 작업(작업은 작업 트리에서 돌아 뺀다). 대화가 긴 작업과 나란히 돌므로 무엇이 도는지 알려 준다. */
  readonly runningJobs?: (projectId: number) => readonly Job[];
  /** 대화의 Claude 에게 주는 에이전트의 지금 상태(작업, 기다리는 승인). */
  readonly teamNote?: (projectId: number) => string;
  /** 기준 문서의 주장. 기준 문서가 없는 연구면 빈 목록. */
  readonly claims?: (projectId: number) => Promise<readonly ClaimRef[]>;
  /** 그 주장들을 판정할 확정된 기준. 하나라도 기준이 없거나 이은 주장이 없으면 빈 목록(탐색). */
  readonly criteria?: (projectId: number, claims: readonly string[]) => Promise<readonly string[]>;
  /** 어느 일에 어느 모델을 썼는지 남긴다(AI 활용 고지에 쓴다). */
  readonly noteUse?: (projectId: number, use: string, model: string) => void;
  /** 샌드박스 셸의 git 사용자(기본: 호스트의 git 전역 설정에서 이름과 메일만). */
  readonly gitIdentity?: () => GitIdentity;
  /** 샌드박스 셸이 읽지도 쓰지도 못하게 더 막는 절대 경로(`RequestArgs.shellDenyPaths`). */
  readonly shellDenyPaths?: readonly string[];
  /** 대화가 제안한 실험에 대화 세션의 갈래를 줄 때 쓴다(기본: SDK `forkSession`). */
  readonly forkSession?: ForkSessionFn;
}

/** 작업 종류마다 Claude 를 돌리는 처리기. 세션 규칙(설계 5.3)과 기록 상태 맞추기를 여기서 한다. */
export class Handlers {
  readonly #deps: HandlerDeps;

  constructor(deps: HandlerDeps) {
    this.#deps = deps;
  }

  handle(job: Job, ctx: JobContext): Promise<JobResult> {
    const kind = job.kind as JobKind;
    const s = this.#deps.services;
    switch (kind) {
      case 'OVERVIEW':
        return this.#overview(job, ctx);
      case 'ANALYZE': {
        const input = job.input as JobInputs['ANALYZE'];
        const ref = s.references.inProject(input.projectId, input.referenceId);
        s.references.setStatus(ref.id, 'ANALYZING');
        return this.#once(job, ctx, kind, input.projectId, analyzePrompt(ref), null, null);
      }
      case 'COMPARE':
        return this.#compare(job, ctx);
      case 'VERIFY':
        return this.#verify(job, ctx);
      case 'CLAIM_CHECK':
        return this.#claimCheck(job, ctx);
      case 'SEARCH': {
        const input = job.input as JobInputs['SEARCH'];
        const known = () =>
          s.candidates
            .list(input.projectId)
            .sort((a, b) => b.id - a.id)
            // 대기 중인 후보는 「선행연구 찾기」가 다시 골라 서재에 넣을 수 있어 빼 두지 않는다
            .filter((c) => input.discover !== true || c.state !== 'PENDING')
            .map((c) => c.title);
        const prompt =
          input.discover === true
            ? discoverPrompt(known())
            : input.since === undefined
              ? searchPrompt(input.keywords)
              : newPapersPrompt(input.keywords, input.since, known());
        return this.#once(job, ctx, kind, input.projectId, prompt, null, null);
      }
      case 'CHAT':
      case 'CHAT_RUN':
        return this.#chat(job, ctx, kind);
      case 'EXP_PLAN':
        return this.#plan(job, ctx);
      case 'EXP_RUN':
        return this.#run(job, ctx);
      case 'EXP_VERIFY':
        return this.#verifyExperiment(job, ctx);
      case 'STATUS': {
        const input = job.input as JobInputs['STATUS'];
        return this.#once(job, ctx, kind, input.projectId, statusPrompt(), null, null);
      }
      case 'CLAIMS':
      case 'DIRECTION':
        return this.#setup(job, ctx, kind);
    }
  }

  /** 새 문헌만 비교할 때 이어 쓸 앞 비교. 전부 다시 비교하거나 비교 기준이 아직 없으면 null. */
  #pastComparison({ projectId, onlyNew }: JobInputs['COMPARE']): ComparePast | null {
    const s = this.#deps.services;
    const axes = s.projects.get(projectId).compareAxes ?? [];
    if (onlyNew !== true || axes.length === 0) {
      return null;
    }
    const titles = new Map(s.references.list(projectId).map((r) => [r.id, r.title]));
    const rows = s.records.comparisons(projectId).filter((r) => r.overlap !== null);
    return { axes, rows: rows.map((row) => ({ title: titles.get(row.referenceId) ?? '', row })) };
  }

  #claims(projectId: number): Promise<readonly ClaimRef[]> {
    return this.#deps.claims?.(projectId) ?? Promise.resolve([]);
  }

  async #compare(job: Job, ctx: JobContext): Promise<JobResult> {
    const input = job.input as JobInputs['COMPARE'];
    const s = this.#deps.services;
    const past = this.#pastComparison(input);
    const targets = compareTargets(s.references.list(input.projectId), s.records.comparisons(input.projectId), past);
    // 다시 비교할 문헌의 옛 겹침 값을 보이면 그대로 따라 매긴다
    const again = new Set(targets.map((r) => r.id));
    const others = past === null ? null : { ...past, rows: past.rows.filter(({ row }) => !again.has(row.referenceId)) };
    const claims = await this.#claims(input.projectId);
    const ids = claims.map((c) => c.id);
    const settled = new Map(targets.map((r) => [r.id, s.records.settled(input.projectId, r.id, ids)]));
    const prompt = comparePrompt(targets, others, claims, settled);
    const result = await this.#execute(job, ctx, 'COMPARE', input.projectId, prompt, null, null, [], { settled });
    // Claude 가 빠뜨린 문헌은 옛 기록이 남아 비교한 것처럼 보인다
    const saved = new Set(s.records.comparisons(input.projectId).flatMap((r) => (r.jobId === job.id ? [r.referenceId] : [])));
    const left = targets.filter((r) => !saved.has(r.id));
    if (left.length > 0) {
      ctx.emit(
        'ERROR',
        `비교하지 않고 끝난 문헌 ${left.length}편: ${left.map((r) => r.title).join(', ')}. 「새 문헌 비교」로 다시 비교할 수 있습니다.`,
      );
    }
    return result;
  }

  /** 줄에서 기다리는 사이 비교가 바뀌거나 검증이 끝났을 수 있어 시작할 때 다시 본다. */
  async #verify(job: Job, ctx: JobContext): Promise<JobResult> {
    const { projectId, referenceId } = job.input as JobInputs['VERIFY'];
    const s = this.#deps.services;
    const ref = s.references.inProject(projectId, referenceId);
    const row = s.records.comparisons(projectId).find((r) => r.referenceId === referenceId);
    const todo = row === undefined ? null : checkedComparison(row, ref, s.projects.requireFolder(projectId).root).todo;
    if (row === undefined || todo === null) {
      return { text: '검증할 판단이 없습니다.', sessionId: '', model: null };
    }
    const verify = { referenceId, comparedAt: row.createdAt.getTime(), todo, saved: false };
    const prompt = verifyPrompt(ref, todo, await this.#claims(projectId));
    const result = await this.#execute(job, ctx, 'VERIFY', projectId, prompt, null, null, [], { verify });
    if (!verify.saved) {
      throw new Error('검증 기록(save_verification) 없이 끝났습니다. 다시 검증해 보세요.');
    }
    return result;
  }

  async #claimCheck(job: Job, ctx: JobContext): Promise<JobResult> {
    const { projectId } = job.input as JobInputs['CLAIM_CHECK'];
    const { projects, records, decisions } = this.#deps.services;
    const before = projects.get(projectId).claimCheck?.checkedAt ?? 0;
    const prompt = claimCheckPrompt(
      await this.#claims(projectId),
      records.comparisons(projectId).length,
      decisions
        .valid(projectId)
        .filter((d) => d.source === 'approval')
        .slice(0, 20)
        .map((d) => `${d.title}: ${d.outcome}`),
    );
    const result = await this.#once(job, ctx, 'CLAIM_CHECK', projectId, prompt, null, null);
    if ((projects.get(projectId).claimCheck?.checkedAt ?? 0) <= before) {
      throw new Error('점검 기록(save_claim_check) 없이 끝났습니다. 다시 점검해 보세요.');
    }
    return result;
  }

  async #overview(job: Job, ctx: JobContext): Promise<JobResult> {
    const { projectId } = job.input as JobInputs['OVERVIEW'];
    try {
      return await this.#once(job, ctx, 'OVERVIEW', projectId, overviewPrompt(), null, null);
    } finally {
      this.#deps.services.projects.refreshQuestion(projectId);
    }
  }

  /** 대화 한 차례(「웹」 `CHAT`, 「실행」 `CHAT_RUN`). 두 모드가 프로젝트의 대화 세션 하나를 이어 쓴다. */
  async #chat(job: Job, ctx: JobContext, kind: 'CHAT' | 'CHAT_RUN'): Promise<JobResult> {
    const { projectId, message } = job.input as JobInputs[typeof kind];
    const s = this.#deps.services;
    // 접수 뒤 줄에서 기다리는 사이 바뀔 일은 없지만, 셸 작업은 실행 때 한 번 더 본다(EXP_RUN 과 같다)
    const runBlocked = kind === 'CHAT_RUN' ? s.experiments.chatRunBlockedReason() : null;
    if (runBlocked !== null) {
      throw new Error(runBlocked);
    }
    const { chatSessionId, chatEpoch } = s.projects.get(projectId);
    const proposed: number[] = [];
    try {
      const result = await this.#resuming(job, ctx, kind, projectId, chatPrompt(message), chatSessionId, null, proposed);
      // 도는 사이 「새 대화」를 눌렀으면(세대가 바뀌었으면) 이 대화의 세션을 저장하지 않는다
      this.#deps.services.projects.replaceChatSession(projectId, chatEpoch, result.sessionId);
      await this.#forkChatInto(ctx, result.sessionId, proposed);
      return result;
    } finally {
      this.#deps.services.projects.refreshQuestion(projectId);
    }
  }

  /**
   * 대화가 제안한 실험마다 이 차례까지의 대화 세션 갈래(fork)를 실험 세션으로 적는다. 승인한 실행(EXP_RUN)과 피드백
   * 재계획이 그 갈래를 이어 써서 대화 맥락을 안다. 대화 세션 자체를 이어 쓰면 실행 기록이 대화에 섞이므로 갈래로 한다.
   * 실험마다 따로 만든다(실험마다 한 세션). 만들지 못하면 알리고 지금처럼 새 세션으로 돌게 둔다(대화는 성공).
   */
  async #forkChatInto(ctx: JobContext, sessionId: string, proposed: readonly number[]): Promise<void> {
    const { experiments } = this.#deps.services;
    const fork = this.#deps.forkSession ?? sdkForkSession;
    let joined = 0;
    for (const id of new Set(proposed)) {
      if (experiments.get(id).sessionId !== null) {
        continue;
      }
      try {
        experiments.setSession(id, await fork(sessionId));
        joined++;
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        ctx.emit('ERROR', `대화 맥락을 잇지 못해 실험 ${id}은 새 세션으로 실행됩니다: ${reason}`);
      }
    }
    if (joined > 0) {
      ctx.emit('INFO', `대화 맥락을 실험 ${joined}개에 이었습니다(대화 세션의 갈래).`);
    }
  }

  /** 대화 옆에서 도는 작업(자기 자신은 뺀다). */
  #runningNote(job: Job): string {
    const { projectId } = job.input as JobInputs['CHAT'];
    return runningGuide((this.#deps.runningJobs?.(projectId) ?? []).filter((j) => j.id !== job.id).map((j) => j.title));
  }

  async #plan(job: Job, ctx: JobContext): Promise<JobResult> {
    const input = job.input as JobInputs['EXP_PLAN'];
    const { experiments } = this.#deps.services;
    const target = input.experimentId === undefined ? null : experiments.inProject(input.projectId, input.experimentId);
    const prompt =
      target === null ? planPrompt(input.idea ?? '', await this.#claims(input.projectId)) : replanPrompt(target, input.feedback ?? '');
    const proposed: number[] = [];
    const result = await this.#resuming(
      job,
      ctx,
      'EXP_PLAN',
      input.projectId,
      prompt,
      target?.sessionId ?? null,
      target?.id ?? null,
      proposed,
    );
    // 계획 -> 실행 -> 재계획은 실험마다 한 세션을 이어 쓴다: 이번 실행이 계획을 남긴 실험에 세션을 적는다
    for (const id of new Set([...proposed, ...(target === null ? [] : [target.id])])) {
      experiments.setSession(id, result.sessionId);
    }
    return result;
  }

  async #run(job: Job, ctx: JobContext): Promise<JobResult> {
    const { projectId, experimentId } = job.input as JobInputs['EXP_RUN'];
    const { experiments } = this.#deps.services;
    const blocked = experiments.runBlockedReason();
    if (blocked !== null) {
      throw new Error(blocked);
    }
    const { claims } = experiments.get(experimentId);
    const criteria = claims === null || claims.length === 0 ? [] : ((await this.#deps.criteria?.(projectId, claims)) ?? []);
    const exp = experiments.markRunning(experimentId, job.id, criteria);
    // 실행은 기록의 승인한 계획을 프롬프트로 받는다(runPrompt). plan.md 는 사본이라 실행 전에 기록에서 다시 쓴다
    experiments.rewritePlanMd(exp);
    const result = await this.#resuming(job, ctx, 'EXP_RUN', projectId, runPrompt(exp), exp.sessionId, exp.id);
    experiments.setSession(exp.id, result.sessionId);
    return result;
  }

  /** 실행한 세션과 다른 세션이 기록된 값과 결론을 모르는 채 결과 파일에서 다시 계산한다. */
  async #verifyExperiment(job: Job, ctx: JobContext): Promise<JobResult> {
    const { projectId, experimentId } = job.input as JobInputs['EXP_VERIFY'];
    const { experiments, projects } = this.#deps.services;
    const exp = experiments.inProject(projectId, experimentId);
    const cwd = blindFolder(projects.requireFolder(projectId).root, exp);
    try {
      return await this.#execute(job, ctx, 'EXP_VERIFY', projectId, recheckPrompt(exp), null, exp.id, [], { isolated: cwd });
    } finally {
      removeRunTempDir(cwd);
    }
  }

  /** 「새 연구 시작하기」의 후보와 초안. 후보를 만들며 읽은 것을 초안이 알도록 세션 하나를 이어 쓴다. */
  async #setup(job: Job, ctx: JobContext, kind: SetupKind): Promise<JobResult> {
    const { projectId, feedback } = job.input as JobInputs[SetupKind];
    const { setup } = this.#deps.services;
    const { brief, claim, sessionId } = setup.get(projectId);
    if (brief === null || (kind === 'DIRECTION' && claim === null)) {
      throw new Error('앞 단계를 마치지 않아 진행할 수 없습니다.');
    }
    const prompt =
      kind === 'CLAIMS'
        ? feedback === undefined
          ? claimsPrompt(brief)
          : reclaimPrompt(brief, feedback)
        : feedback === undefined
          ? directionPrompt(brief, claim ?? '')
          : redirectPrompt(brief, claim ?? '', feedback);
    const result = await this.#resuming(job, ctx, kind, projectId, prompt, sessionId, null);
    setup.setSession(projectId, result.sessionId);
    return result;
  }

  /** 새 세션으로 한 번. */
  #once(
    job: Job,
    ctx: JobContext,
    kind: JobKind,
    projectId: number,
    prompt: string,
    session: string | null,
    experimentId: number | null,
  ): Promise<JobResult> {
    return this.#execute(job, ctx, kind, projectId, prompt, session, experimentId, []);
  }

  /** 세션을 이어 쓰되, 이어 쓸 세션이 없어졌으면 새 세션으로 한 번 더. */
  async #resuming(
    job: Job,
    ctx: JobContext,
    kind: JobKind,
    projectId: number,
    prompt: string,
    session: string | null,
    experimentId: number | null,
    proposed: number[] = [],
  ): Promise<JobResult> {
    return resumeOrRestart(session, (s) => this.#execute(job, ctx, kind, projectId, prompt, s, experimentId, proposed), {
      signal: ctx.signal,
      onRestart: () => ctx.emit('INFO', SESSION_RESTARTED),
    });
  }

  async #execute(
    job: Job,
    ctx: JobContext,
    kind: JobKind,
    projectId: number,
    prompt: string,
    session: string | null,
    experimentId: number | null,
    proposed: number[],
    extra: {
      readonly verify?: ToolContext['verify'];
      readonly settled?: ToolContext['settled'];
      /** 연구 폴더 대신 쓸 폴더. 연구 폴더와 문맥은 숨긴다. */ readonly isolated?: string;
    } = {},
  ): Promise<JobResult> {
    const s = this.#deps.services;
    const project = s.projects.requireFolder(projectId);
    // 주장을 적는 도구가 있는 실행만 기준 문서를 읽는다(git 을 부른다)
    const claims = KINDS[kind].researchTools.some((t) => CLAIM_TOOLS.includes(t)) ? (await this.#claims(projectId)).map((c) => c.id) : [];
    const toolCtx: ToolContext = {
      projectId,
      jobId: job.id,
      kind,
      experimentId,
      services: s,
      proposed,
      claims,
      ...(extra.verify === undefined ? {} : { verify: extra.verify }),
      ...(extra.settled === undefined ? {} : { settled: extra.settled }),
    };
    // 앱 안 MCP 서버는 실행마다 새로 만든다(한 인스턴스는 한 번에 한 연결만 받는다)
    // 새 문헌만 비교할 때 기준을 바꾸면 앞 비교의 칸이 비므로 그 도구를 빼 둔다
    const keepAxes = kind === 'COMPARE' && this.#pastComparison(job.input as JobInputs['COMPARE']) !== null;
    const tools = KINDS[kind].researchTools.filter((t) => !keepAxes || t !== 'set_comparison_axes');
    const server = createResearchServer(toolCtx, tools);
    const research = s.projects.readResearchMd(projectId);
    const context = contextPrompt({
      project,
      researchMd: research.exists ? research.text : null,
      references: s.references.list(projectId),
      compared: s.records.comparisons(projectId).length,
      findings: s.records.findings(projectId, 5),
      todos: s.records.todos(projectId).filter((t) => !t.done),
      experiments: s.experiments.list(projectId),
    });
    const guided = [
      context,
      ...(tools.includes(FIND_PAPERS) ? [PAPERS_GUIDE] : []),
      ...(tools.includes('find_records') ? [RECORDS_GUIDE] : []),
    ].join('\n');
    // 대화는 파일을 고치고(「실행」은 명령도 돌린다) 무엇을 할 수 있고 무엇은 못 하는지 안내를 덧붙인다
    const appendSystemPrompt =
      extra.isolated !== undefined
        ? '' // 문맥에는 이 실험의 값과 결론이 들어 있다
        : kind === 'CHAT' || kind === 'CHAT_RUN'
          ? `${guided}\n${chatGuide(kind)}${this.#deps.teamNote?.(projectId) ?? ''}${this.#runningNote(job)}`
          : guided;
    // 샌드박스 실행은 그 실행에만 쓰는 임시 폴더를 준다(run-temp.ts). 셸의 git 설정도 그 안에 만든다(shell-git.ts)
    const tempDir = KINDS[kind].sandbox ? makeRunTempDir() : null;
    try {
      // Linux 샌드박스의 쓰기 금지는 실행을 시작할 때 있는 자리만 막는다(Claude Code 문서). 셸이 못 쓰게 막는 앱 관리
      // 폴더(references/, experiments/)는 앱이 미리 만든다
      for (const dir of KINDS[kind].shellDenyWrites.filter((d) => APP_MANAGED_DIRS.includes(d))) {
        ensureDirInside(project.root, dir);
      }
      if (tempDir !== null) {
        writeRunGitConfig(tempDir, (this.#deps.gitIdentity ?? hostGitIdentity)());
      }
      const args = {
        cwd: extra.isolated ?? project.root,
        prompt,
        appendSystemPrompt,
        server,
        resumeSessionId: session,
        model: this.#deps.model,
        effort: this.#deps.effort,
        allowedDomains: project.allowedDomains ?? DEFAULT_ALLOWED_DOMAINS,
        shellReads: project.shellReadPaths ?? [],
        shellDenyPaths: [...(this.#deps.shellDenyPaths ?? []), ...(extra.isolated === undefined ? [] : [project.root])],
        signal: ctx.signal,
        onActivity: ctx.emit,
      };
      const request = requestFor(kind, tempDir === null ? args : { ...args, tempDir });
      const run = await withModel(this.#deps.run, request, (model) => this.#deps.noteUse?.(projectId, kind, model)).catch((e: unknown) => {
        // 샌드박스를 띄우지 못했으면(Linux 의 bubblewrap, socat 없음, AppArmor 등) 사람이 할 일을 붙인다
        throw (KINDS[kind].sandbox ? sandboxFailureHint(e, kind === 'CHAT_RUN') : null) ?? e;
      });
      ctx.noteRun(run);
      return { text: run.text, sessionId: run.sessionId, model: run.model };
    } finally {
      if (tempDir !== null) {
        removeRunTempDir(tempDir);
      }
    }
  }
}
