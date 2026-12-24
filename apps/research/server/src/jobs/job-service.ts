import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import { JobEvents } from '@forgestead/agent-core/jobs/events.ts';
import { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import type { Job, JobEventRow } from '@forgestead/agent-core/jobs/schema.ts';
import { isFinished } from '@forgestead/agent-core/jobs/schema.ts';
import { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import {
  CHAT_KINDS,
  CHAT_MODE_KINDS,
  type ChatMode,
  JOB_KIND_LABELS,
  JOB_KINDS,
  type JobKind,
  SETUP_KINDS,
  type SetupKind,
} from '../api/research.ts';
import type { ChatCommand } from '../api/views.ts';
import type { ResearchDb } from '../db/open.ts';
import type { ReferenceRow } from '../db/schema.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import { commandTimeline } from '../experiment/commands.ts';
import { MeasureGate } from '../machine/measure-gate.ts';
import { checkedComparison } from '../record/evidence.ts';
import { compareTargets } from '../reference/compare-targets.ts';
import type { ToolServices } from '../tools/research-tools.ts';
import { type ForkSessionFn, Handlers, type JobInputs } from './handlers.ts';
import { editedFiles, recordCounts } from './job-records.ts';
import type { ClaimRef } from './prompts.ts';
import type { GitIdentity } from './shell-git.ts';

export interface JobServiceDeps {
  readonly run: RunClaude;
  readonly model: string | null;
  /** 생각 수준. 없거나 null 이면 Claude Code 기본. */
  readonly effort?: string | null;
  /** 대화의 Claude 에게 주는 에이전트의 지금 상태(`HandlerDeps.teamNote`). */
  readonly teamNote?: (projectId: number) => string;
  /** 기준 문서의 주장(`HandlerDeps.claims`). */
  readonly claims?: (projectId: number) => Promise<readonly ClaimRef[]>;
  /** 주장을 판정할 확정된 기준(`HandlerDeps.criteria`). */
  readonly criteria?: (projectId: number, claims: readonly string[]) => Promise<readonly string[]>;
  /** 쓴 모델 남기기(`HandlerDeps.noteUse`). */
  readonly noteUse?: (projectId: number, use: string, model: string) => void;
  /** 이 PC 에서 재는 실험이 도는 동안 비켜선다. */
  readonly gate?: MeasureGate;
  /** 샌드박스 셸의 git 사용자(시험이 바꾼다). 없으면 호스트의 git 전역 설정. */
  readonly gitIdentity?: () => GitIdentity;
  /** 샌드박스 셸이 읽지도 쓰지도 못하게 더 막는 절대 경로(`RequestArgs.shellDenyPaths`). */
  readonly shellDenyPaths?: readonly string[];
  /** 대화 세션의 갈래 만들기(`HandlerDeps.forkSession`). 시험이 바꾼다. */
  readonly forkSession?: ForkSessionFn;
  readonly now?: () => number;
}

const MAX_TITLE = 80;
/** 기록 없이 끝난 작업의 이유(화면에 보인다). */
export const NO_ANALYSIS = '분석 기록(save_paper_analysis) 없이 끝났습니다. 다시 분석해 보세요.';
export const NO_CHECK = '검증 기록(save_experiment_check) 없이 끝났습니다. 다시 검증해 보세요.';
export const NO_RESULT = '결과 기록(record_experiment_result) 없이 끝났습니다.';

/** core 작업 줄이 이벤트를 한 번에 주는 최대 개수(`JobStore.events`). 그보다 많으면 나눠 읽는다. */
const EVENT_PAGE = 2000;

/**
 * 긴 작업(실험 실행, 작업은 2시간까지)과 나란히 도는 줄. 대화의 두 모드는 세션 하나를 이어 쓰므로 한 줄에서 차례를 지키고,
 * Manager 와 점검, 「새 연구 시작하기」는 연구 폴더를 읽기만 하므로 따로 둔다.
 */
export const SIDE_LANES: readonly (readonly string[])[] = [
  CHAT_KINDS,
  ['H_MANAGER'],
  ['H_AUDIT', 'H_PAPER', 'H_SUBMIT', 'H_REPLY', 'H_OBJECT'],
  SETUP_KINDS,
];

/** 대화 한 번이 남긴 것(「이번에 남긴 기록」의 칩). */
export interface ChatOutcome {
  readonly records: Record<string, number>;
  readonly files: string[];
  readonly commands: ChatCommand[];
}

/**
 * Claude 작업 접수와 조회. core 작업 줄에 연구 작업(`JOB_KINDS`)의 처리기를 붙이고, 끝난 작업에 맞춰 기록 상태를
 * 맞춘다. 대화와 Manager 는 곁줄에서 돌아({@link SIDE_LANES}) 긴 실험이 도는 동안에도 답한다. scope 는 프로젝트 id(글).
 */
export class JobService {
  readonly store: JobStore;
  readonly events: JobEvents;
  readonly queue: JobLanes;
  readonly #s: ToolServices;

  constructor(db: ResearchDb, services: ToolServices, deps: JobServiceDeps) {
    this.#s = services;
    this.store = new JobStore(db, deps.now);
    this.events = new JobEvents();
    this.queue = new JobLanes(db, this.events, SIDE_LANES, deps.now === undefined ? {} : { now: deps.now });
    const gate = deps.gate ?? new MeasureGate();
    const handlers = new Handlers({
      services,
      run: deps.run,
      model: deps.model,
      effort: deps.effort ?? null,
      runningJobs: (projectId) => this.store.list({ scope: String(projectId), kinds: JOB_KINDS, statuses: ['RUNNING'] }),
      ...(deps.teamNote === undefined ? {} : { teamNote: deps.teamNote }),
      ...(deps.claims === undefined ? {} : { claims: deps.claims }),
      ...(deps.criteria === undefined ? {} : { criteria: deps.criteria }),
      ...(deps.noteUse === undefined ? {} : { noteUse: deps.noteUse }),
      ...(deps.gitIdentity === undefined ? {} : { gitIdentity: deps.gitIdentity }),
      ...(deps.shellDenyPaths === undefined ? {} : { shellDenyPaths: deps.shellDenyPaths }),
      ...(deps.forkSession === undefined ? {} : { forkSession: deps.forkSession }),
    });
    for (const kind of JOB_KINDS) {
      const talk = kind === 'CHAT' || kind === 'CHAT_RUN';
      this.queue.handle(kind, (job, ctx) => gate.run(ctx, talk, () => handlers.handle(job, ctx)));
    }
    // 끝난 작업(줄 선 채 중단된 것 포함)에 맞춰 참고 문헌과 실험의 상태를 맞춘다
    this.events.subscribe((m) => {
      if (m.type === 'job' && isFinished(m.job.status)) {
        this.#reconcile(m.job);
      }
    });
  }

  /** 줄을 돌린다(앞 프로세스에서 끊긴 작업은 닫는다). */
  start(): Job[] {
    return this.queue.start();
  }

  close(): Promise<void> {
    return this.queue.close();
  }

  overview(projectId: number): Job {
    this.#s.projects.requireFolder(projectId);
    return this.#submit('OVERVIEW', projectId, '연구 개요 초안', { projectId });
  }

  /** `quiet`: 「선행연구 찾기」가 이어서 돌리는 분석(완료를 하나씩 알리지 않는다). */
  analyze(ref: ReferenceRow, quiet = false): Job {
    if (ref.file === null) {
      throw new InputError('PDF가 없는 참고 문헌(링크만)은 분석할 수 없습니다. PDF를 올려 주세요.');
    }
    const active = this.store.list({ scope: String(ref.projectId), kinds: ['ANALYZE'], statuses: ['QUEUED', 'RUNNING'] });
    const same = active.find((j) => (j.input as JobInputs['ANALYZE']).referenceId === ref.id);
    if (same !== undefined) {
      return same;
    }
    this.#s.references.setStatus(ref.id, 'NEW');
    return this.#submit('ANALYZE', ref.projectId, ref.title, {
      projectId: ref.projectId,
      referenceId: ref.id,
      ...(quiet ? { quiet } : {}),
    });
  }

  /** 내 연구와 비교. `onlyNew` 면 아직 비교하지 않은 문헌만 견준다. */
  compare(projectId: number, onlyNew = false): Job {
    this.#s.projects.requireFolder(projectId);
    const targets = this.compareTargets(projectId, onlyNew);
    if (targets.length === 0) {
      throw new InputError(
        onlyNew ? '새로 비교할 참고 문헌이 없습니다.' : '분석을 마친 참고 문헌이 없습니다. PDF를 넣어 분석한 뒤 비교하세요.',
      );
    }
    return this.#submit('COMPARE', projectId, `참고 문헌 ${targets.length}개`, { projectId, ...(onlyNew ? { onlyNew } : {}) });
  }

  compareTargets(projectId: number, onlyNew: boolean): ReferenceRow[] {
    const axes = this.#s.projects.get(projectId).compareAxes ?? [];
    return compareTargets(this.#s.references.list(projectId), this.#s.records.comparisons(projectId), onlyNew ? { axes } : null);
  }

  /** 원문과 견줄 판단이 남은 문헌. 원문이 없거나 이미 검증한 것은 빠진다. */
  verifyTargets(projectId: number): ReferenceRow[] {
    const { root } = this.#s.projects.get(projectId);
    const rows = new Map(this.#s.records.comparisons(projectId).map((r) => [r.referenceId, r]));
    return this.#s.references.list(projectId).filter((ref) => {
      const row = rows.get(ref.id);
      return row !== undefined && checkedComparison(row, ref, root).todo !== null;
    });
  }

  /** 원문 검증을 문헌마다 하나씩 접수한다(한 세션이 한 논문만 읽는다). 이미 줄에 있는 문헌은 건너뛴다. */
  verify(projectId: number): Job[] {
    this.#s.projects.requireFolder(projectId);
    const waiting = new Set(this.verifying(projectId).map((j) => (j.input as JobInputs['VERIFY']).referenceId));
    return this.verifyTargets(projectId)
      .filter((ref) => !waiting.has(ref.id))
      .map((ref) => this.#submit('VERIFY', projectId, ref.title, { projectId, referenceId: ref.id, quiet: true }));
  }

  verifying(projectId: number): Job[] {
    return this.store.list({ scope: String(projectId), kinds: ['VERIFY'], statuses: ['QUEUED', 'RUNNING'], limit: 500 });
  }

  /** 「방향 점검」. 비교한 문헌이 있어야 하고 한 번에 하나만 돈다. */
  claimCheck(projectId: number): Job {
    this.#s.projects.requireFolder(projectId);
    if (this.#s.records.comparisons(projectId).length === 0) {
      throw new InputError('비교한 선행연구가 없습니다. 「문헌」에서 선행연구를 찾아 비교한 뒤 점검하세요.');
    }
    const active = this.store.list({ scope: String(projectId), kinds: ['CLAIM_CHECK'], statuses: ['QUEUED', 'RUNNING'] })[0];
    return active ?? this.#submit('CLAIM_CHECK', projectId, '핵심 주장과 선행연구', { projectId });
  }

  /** 「선행연구 찾기」의 첫 작업. 뒤를 잇는 일은 `LiteratureRunService` 가 한다. */
  discover(projectId: number): Job {
    this.#s.projects.requireFolder(projectId);
    return this.#submit('SEARCH', projectId, '선행연구 찾기', { projectId, keywords: [], discover: true });
  }

  search(projectId: number, keywords: readonly string[]): Job {
    this.#s.projects.requireFolder(projectId);
    const clean = [...new Set(keywords.map((k) => k.trim()).filter((k) => k !== ''))];
    if (clean.length === 0) {
      throw new InputError('검색 키워드를 하나 이상 넣어 주세요.');
    }
    return this.#submit('SEARCH', projectId, clean.join(', '), { projectId, keywords: clean });
  }

  /** 새 논문 자동 검색: `since` 뒤에 나온 것만 찾는다. */
  searchNew(projectId: number, keywords: readonly string[], since: Date): Job {
    this.#s.projects.requireFolder(projectId);
    const day = [since.getFullYear(), since.getMonth() + 1, since.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    return this.#submit('SEARCH', projectId, `새 논문(${keywords.join(', ')})`, { projectId, keywords, since: day });
  }

  /**
   * 대화 한 차례. 모드: RUN = 「실행」(`CHAT_RUN`, 샌드박스 셸, 웹 없음), WEB = 「웹」(`CHAT`, 웹 도구, 셸 없음).
   * 「실행」은 Windows 에서 이유를 담아 거부한다(셸을 가둘 샌드박스가 없다).
   */
  chat(projectId: number, message: string, mode: ChatMode = 'RUN'): Job {
    this.#s.projects.requireFolder(projectId);
    const text = message.trim();
    if (text === '') {
      throw new InputError('메시지를 입력해 주세요.');
    }
    const runBlocked = mode === 'RUN' ? this.#s.experiments.chatRunBlockedReason() : null;
    if (runBlocked !== null) {
      throw new InputError(runBlocked);
    }
    return this.#submit(CHAT_MODE_KINDS[mode], projectId, text, { projectId, message: text });
  }

  /** 새 대화: 다음 대화부터 새 세션. 도는 대화가 있으면 그 세션은 끝나도 저장하지 않는다. */
  resetChat(projectId: number): void {
    this.#s.projects.resetChat(projectId);
  }

  plan(projectId: number, idea: string): Job {
    this.#s.projects.requireFolder(projectId);
    const text = idea.trim();
    if (text === '') {
      throw new InputError('실험 아이디어를 입력해 주세요.');
    }
    return this.#submit('EXP_PLAN', projectId, text, { projectId, idea: text });
  }

  /** 피드백: 같은 세션으로 계획을 다시 접수한다. */
  replan(experimentId: number, feedback: string): Job {
    const exp = this.#s.experiments.checkFeedback(experimentId, feedback);
    return this.#submit('EXP_PLAN', exp.projectId, `실험 ${pad(exp.no)} 재계획: ${feedback.trim()}`, {
      projectId: exp.projectId,
      experimentId: exp.id,
      feedback: feedback.trim(),
    });
  }

  /**
   * 승인: `PLANNED` -> `APPROVED` 뒤 `EXP_RUN` 접수. Windows 에서는 이유와 함께 거부한다(400). 그 실험의 계획 작업
   * (처음 계획이나 재계획)이 줄에 있거나 도는 중이면 거부한다(409): 승인하면 재계획이 버려지고 옛 계획으로 돌기 때문이다.
   */
  approve(experimentId: number): Job {
    const current = this.#s.experiments.get(experimentId);
    if (this.planningCheck(current.projectId)(current)) {
      throw new ConflictError('이 실험의 재계획이 아직 끝나지 않았습니다. 새 계획이 나온 뒤 승인하세요.');
    }
    const exp = this.#s.experiments.approve(experimentId);
    const job = this.#submit('EXP_RUN', exp.projectId, `실험 ${pad(exp.no)} 실행: ${exp.title}`, {
      projectId: exp.projectId,
      experimentId: exp.id,
    });
    this.#s.experiments.noteRunJob(exp.id, job.id);
    return job;
  }

  /** 끝난 실험을 다른 세션이 다시 계산한다. 실행이 끝나면 저절로, 화면에서는 사람이 다시 부른다. */
  verifyExperiment(experimentId: number): Job {
    const current = this.#s.experiments.get(experimentId);
    this.#s.projects.requireFolder(current.projectId);
    const blocked = this.#s.experiments.runBlockedReason();
    if (blocked !== null) {
      throw new InputError(blocked);
    }
    const active = this.store
      .list({ scope: String(current.projectId), kinds: ['EXP_VERIFY'], statuses: ['QUEUED', 'RUNNING'] })
      .find((j) => (j.input as JobInputs['EXP_VERIFY']).experimentId === experimentId);
    if (active !== undefined) {
      return active;
    }
    const exp = this.#s.experiments.startCheck(experimentId);
    return this.#submit('EXP_VERIFY', exp.projectId, `실험 ${pad(exp.no)}: ${exp.title}`, {
      projectId: exp.projectId,
      experimentId: exp.id,
    });
  }

  /**
   * 그 프로젝트에서 계획 작업(처음 계획이나 재계획)이 줄에 있거나 도는 실험인지 가리는 함수. 승인 거부(409)와 현황의
   * 「승인 대기」 셈이 같은 기준을 쓴다(재계획 중인 실험은 아직 사람 차례가 아니다).
   */
  planningCheck(projectId: number): (exp: { readonly id: number; readonly jobId: number | null }) => boolean {
    const plans = this.store.list({ scope: String(projectId), kinds: ['EXP_PLAN'], statuses: ['QUEUED', 'RUNNING'] });
    const jobIds = new Set(plans.map((j) => j.id));
    const experimentIds = new Set(plans.map((j) => (j.input as JobInputs['EXP_PLAN']).experimentId));
    return (exp) => experimentIds.has(exp.id) || (exp.jobId !== null && jobIds.has(exp.jobId));
  }

  status(projectId: number): Job {
    this.#s.projects.requireFolder(projectId);
    return this.#submit('STATUS', projectId, '현황 정리', { projectId });
  }

  /** 「새 연구 시작하기」의 작업. 단계와 겹침은 `setup/setup-flow.ts` 가 먼저 본다. */
  setup(kind: SetupKind, projectId: number, title: string, feedback: string | null): Job {
    return this.#submit(kind, projectId, title, { projectId, ...(feedback === null ? {} : { feedback }) });
  }

  abort(jobId: number): boolean {
    this.find(jobId);
    return this.queue.abort(jobId);
  }

  find(jobId: number): Job {
    const job = this.store.find(jobId);
    if (job === null) {
      throw new NotFoundError(`작업 ${jobId}이 없습니다.`);
    }
    return job;
  }

  list(projectId: number | null, options: { readonly kinds?: readonly JobKind[]; readonly limit?: number } = {}): Job[] {
    return this.store.list({
      ...(projectId === null ? {} : { scope: String(projectId) }),
      ...(options.kinds === undefined ? {} : { kinds: options.kinds }),
      limit: options.limit ?? 100,
    });
  }

  /** 지금 돌거나 줄 선 작업(모든 프로젝트). */
  active(): Job[] {
    return this.store.list({ statuses: ['RUNNING', 'QUEUED'], limit: 200 }).reverse();
  }

  activity(jobId: number, afterId = 0): JobEventRow[] {
    this.find(jobId);
    return this.store.events(jobId, { afterId, limit: 2000 });
  }

  /** 그 작업이 남긴 기록 수(도구 이름 -> 성공한 호출 수). 대화의 「이번에 남긴 기록」 칩. */
  records(jobId: number): Record<string, number> {
    return recordCounts(this.allEvents(jobId));
  }

  /**
   * 그 작업의 이벤트 전부(오래된 것부터). core 는 한 번에 {@link EVENT_PAGE}개까지 주므로 나눠 읽는다 — 긴 「실행」 차례나
   * 실험 실행에서 뒤쪽 명령, 고친 파일, 기록이 빠지지 않게.
   */
  allEvents(jobId: number): JobEventRow[] {
    const out: JobEventRow[] = [];
    for (;;) {
      const page = this.store.events(jobId, { afterId: out.at(-1)?.id ?? 0, limit: EVENT_PAGE });
      out.push(...page);
      if (page.length < EVENT_PAGE) {
        return out;
      }
    }
  }

  /**
   * 기록 수, 고친 파일(작업 폴더 `root` 기준 상대 경로), 돌린 명령을 이벤트를 한 번 읽어 함께. 대화 한 번의 「이번에 남긴
   * 기록」.
   */
  outcome(jobId: number, root: string): ChatOutcome {
    const events = this.allEvents(jobId);
    const commands = commandTimeline(events).map((c) => ({ command: c.command, ok: c.ok, exitCode: c.exitCode, denied: c.denied }));
    return { records: recordCounts(events), files: editedFiles(events, root), commands };
  }

  #submit<K extends JobKind>(kind: K, projectId: number, title: string, input: JobInputs[K]): Job {
    this.#s.projects.requireOpen(projectId);
    const short = title.replace(/\s+/g, ' ').trim();
    const name = `${JOB_KIND_LABELS[kind]}: ${short.length > MAX_TITLE ? `${short.slice(0, MAX_TITLE - 1)}…` : short}`;
    return this.queue.submit(kind, String(projectId), name, input);
  }

  #reconcile(job: Job): void {
    try {
      const reason = job.status === 'ABORTED' ? '중단했습니다.' : (job.error ?? null);
      if (job.kind === 'ANALYZE') {
        const { referenceId } = job.input as JobInputs['ANALYZE'];
        const ref = this.#s.references.get(referenceId);
        if (ref.status === 'NEW' || ref.status === 'ANALYZING') {
          const why = job.status === 'DONE' ? NO_ANALYSIS : `분석하지 못했습니다: ${reason}`;
          if (ref.analysis !== null) {
            // 다시 분석이 실패했다: 앞 분석이 있으면 그것으로 DONE 을 지킨다(비교에서 빠지지 않게)
            this.#s.references.setStatus(ref.id, 'DONE', `다시 분석하지 못해 앞 분석을 그대로 둡니다. ${why}`);
          } else {
            this.#s.references.setStatus(ref.id, 'FAILED', why);
          }
        }
      } else if (job.kind === 'COMPARE' && job.status === 'DONE') {
        // 비교한 세션은 자기 판단을 검증하지 않는다. 새 세션이 원문과 견준다
        this.verify(Number(job.scope));
      } else if (job.kind === 'EXP_RUN') {
        const { experimentId } = job.input as JobInputs['EXP_RUN'];
        this.#s.experiments.closeRun(
          experimentId,
          job.status === 'ABORTED' ? 'ABORTED' : 'FAILED',
          job.status === 'DONE' ? NO_RESULT : `실행하지 못했습니다: ${reason}`,
        );
        if (job.status === 'DONE' && this.#s.experiments.get(experimentId).status === 'DONE') {
          this.verifyExperiment(experimentId);
        }
      } else if (job.kind === 'EXP_VERIFY') {
        const { experimentId } = job.input as JobInputs['EXP_VERIFY'];
        this.#s.experiments.closeCheck(experimentId, job.status === 'DONE' ? NO_CHECK : `검증하지 못했습니다: ${reason}`);
      } else if (job.kind === 'CLAIMS' || job.kind === 'DIRECTION') {
        this.#s.setup.closeJob(Number(job.scope), job.id, job.status === 'DONE' ? null : reason);
      }
    } catch (e) {
      if (!(e instanceof NotFoundError)) {
        log.warn(`작업 ${job.id} 뒤 기록 상태를 맞추지 못했습니다: ${(e as Error).message}`);
      }
    }
  }
}

function pad(no: number): string {
  return String(no).padStart(3, '0');
}
