import { existsSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import { and, desc, eq, max } from 'drizzle-orm';

import {
  CHAT_RUN_WINDOWS_REASON,
  type ExperimentPlan,
  type ExperimentStatus,
  type PlanPaper,
  type Reproduction,
  type RunInfo,
  type Verdict,
} from '../api/research.ts';
import type { ResearchDb } from '../db/open.ts';
import { experiment, type ExperimentRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { missingSandboxTools, SANDBOX_INSTALL_HINT } from '../jobs/sandbox-deps.ts';
import { relativeInside } from '../project/paths.ts';
import type { ProjectService } from '../project/project-service.ts';
import { writeInside } from '../project/safe-write.ts';
import { cleanMemo } from '../record/memo.ts';
import { checkedResult, type CheckInput } from './check.ts';
import { experimentDir, experimentSlug, renderPlan } from './plan-md.ts';
import { renderResult, resultMdPath } from './result-md.ts';
import { captureRunInfo } from './run-info.ts';

/** `propose_experiment` 의 입력. */
export interface ProposeInput extends ExperimentPlan {
  readonly title: string;
  readonly hypothesis: string;
  readonly papers?: readonly PlanPaper[];
  readonly claims?: readonly string[];
}

/** `record_experiment_result` 의 입력. */
export interface ResultInput {
  readonly experimentId: number;
  readonly status: 'SUCCESS' | 'FAILURE';
  readonly metrics: readonly { readonly name: string; readonly value: number; readonly unit?: string | null }[];
  /** 실험 폴더 기준 상대 경로(프로젝트 폴더 기준이나 폴더 안 절대 경로도 받는다). */
  readonly artifacts: readonly string[];
  readonly conclusion: string;
  /** 가설 판정(실행 성공과 따로). */
  readonly verdict: Verdict;
  /** 재현 정보. 시드가 없으면 null 이나 뺀다. */
  readonly reproduction: {
    readonly commands: readonly string[];
    readonly environment: readonly string[];
    readonly seed?: string | null;
  };
}

/** 결과 기록의 답: 남긴 기록과, `result.md` 를 못 썼으면 그 이유(기록은 그대로 남는다). */
export interface RecordedResult {
  readonly row: ExperimentRow;
  readonly fileError: string | null;
}

/** 실험 상태 전이(설계 5.4). 계획을 고치는 것(PLANNED -> PLANNED)은 피드백 재계획이다. */
const TRANSITIONS: Readonly<Record<ExperimentStatus, readonly ExperimentStatus[]>> = {
  PLANNED: ['PLANNED', 'APPROVED', 'ABORTED'],
  APPROVED: ['RUNNING', 'ABORTED', 'FAILED'],
  RUNNING: ['DONE', 'FAILED', 'ABORTED'],
  DONE: [],
  FAILED: [],
  ABORTED: [],
};

export function canTransition(from: ExperimentStatus, to: ExperimentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Windows 에서 `EXP_RUN` 을 받지 않는 이유(화면에 그대로 보인다). */
export const WINDOWS_REASON = 'Windows에서는 실험을 실행하지 않습니다. 셸 명령을 가둘 샌드박스가 없습니다(macOS, Linux에서 실행하세요).';

/** 샌드박스 도구가 없을 때의 이유(화면에 그대로 보인다). */
function missingToolsReason(what: string, missing: readonly string[]): string {
  return `${what}: 이 PC에 샌드박스 도구(${missing.join(', ')})가 없어 셸 명령을 격리할 수 없습니다. 설치한 뒤 다시 시도하세요(${SANDBOX_INSTALL_HINT}).`;
}

export interface ExperimentDeps {
  readonly windows?: () => boolean;
  /** 이 PC 에 없는 샌드박스 도구(시험이 바꾼다). 없으면 `missingSandboxTools`(Linux 의 bwrap, socat). */
  readonly sandboxMissing?: () => readonly string[];
  /** 실행을 시작할 때의 git 커밋과 OS(시험이 바꾼다). 없으면 `captureRunInfo`. */
  readonly runInfo?: (root: string) => RunInfo;
}

/** 실험: 계획 기록, 승인, 실행 상태, 결과 기록. 작업 접수는 작업 서비스가 한다. */
export class ExperimentService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #projects: ProjectService;
  readonly #windows: () => boolean;
  readonly #sandboxMissing: () => readonly string[];
  readonly #runInfo: (root: string) => RunInfo;

  constructor(db: ResearchDb, events: RecordEvents, projects: ProjectService, deps: ExperimentDeps = {}) {
    this.#db = db;
    this.#events = events;
    this.#projects = projects;
    this.#windows = deps.windows ?? isWindows;
    this.#sandboxMissing = deps.sandboxMissing ?? (() => missingSandboxTools());
    this.#runInfo = deps.runInfo ?? captureRunInfo;
  }

  /** 이 PC 에서 실험을 실행할 수 있는가(Windows 가 아니고 샌드박스 도구가 있다). 못 하면 이유. */
  runBlockedReason(): string | null {
    if (this.#windows()) {
      return WINDOWS_REASON;
    }
    const missing = this.#sandboxMissing();
    return missing.length === 0 ? null : missingToolsReason('실험을 실행할 수 없습니다', missing);
  }

  /** 대화의 「실행」(샌드박스 셸)을 쓸 수 있는가. 못 하면 이유. 실험 실행과 같은 조건이고 말만 다르다. */
  chatRunBlockedReason(): string | null {
    if (this.#windows()) {
      return CHAT_RUN_WINDOWS_REASON;
    }
    const missing = this.#sandboxMissing();
    return missing.length === 0 ? null : `${missingToolsReason('대화의 「실행」을 쓸 수 없습니다', missing)} 「웹」은 됩니다.`;
  }

  /**
   * 계획 기록(`propose_experiment`). `replanId` 가 있으면(피드백 재계획) 그 실험의 계획을 고치고, 없으면 새 번호로 만든다.
   * 실험 폴더와 `plan.md` 를 먼저 쓰고(경로에 링크가 끼어 있으면 거부) 기록을 남긴다.
   */
  propose(projectId: number, input: ProposeInput, jobId: number | null = null, replanId: number | null = null): ExperimentRow {
    const root = this.#projects.requireFolder(projectId).root;
    const plan: ExperimentPlan = {
      steps: [...input.steps],
      commands: [...input.commands],
      metrics: [...input.metrics],
      estimatedMinutes: input.estimatedMinutes,
    };
    // plan.md 에는 싣지 않는다: 실험 폴더는 연구 저장소에 올라가고 비교 내용은 거기 올리지 않는다
    const papers = [...(input.papers ?? [])];
    const claims = [...new Set(input.claims ?? [])];
    const current = replanId === null ? null : this.inProject(projectId, replanId);
    if (current !== null) {
      this.#transition(current, 'PLANNED');
    }
    const no =
      current?.no ??
      (this.#db
        .select({ n: max(experiment.no) })
        .from(experiment)
        .where(eq(experiment.projectId, projectId))
        .get()?.n ?? 0) + 1;
    const slug = current?.slug ?? experimentSlug(input.title);
    writeInside(root, `${experimentDir({ no, slug })}/plan.md`, renderPlan({ no, title: input.title, hypothesis: input.hypothesis, plan }));
    let row: ExperimentRow;
    if (current !== null) {
      this.#db
        .update(experiment)
        .set({ title: input.title, hypothesis: input.hypothesis, plan, papers, claims, jobId })
        .where(eq(experiment.id, current.id))
        .run();
      row = this.get(current.id);
    } else {
      row = this.#db
        .insert(experiment)
        .values({ projectId, no, slug, title: input.title, hypothesis: input.hypothesis, plan, papers, claims, status: 'PLANNED', jobId })
        .returning()
        .get();
    }
    this.#events.publish(projectId, 'experiment', row.id, jobId);
    return row;
  }

  list(projectId: number): ExperimentRow[] {
    return this.#db.select().from(experiment).where(eq(experiment.projectId, projectId)).orderBy(desc(experiment.no)).all();
  }

  get(id: number): ExperimentRow {
    const row = this.#db.select().from(experiment).where(eq(experiment.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`실험 ${id}이 없습니다.`);
    }
    return row;
  }

  inProject(projectId: number, id: number): ExperimentRow {
    const row = this.#db
      .select()
      .from(experiment)
      .where(and(eq(experiment.id, id), eq(experiment.projectId, projectId)))
      .get();
    if (row === undefined) {
      throw new InputError(`이 프로젝트에 실험 id ${id}가 없습니다.`);
    }
    return row;
  }

  /**
   * `plan.md` 를 기록(사람이 승인한 계획)에서 다시 쓴다. 실행 직전에 부른다: 사본이 그 사이 바뀌었어도 사람이 보는 파일을
   * 기록과 맞춘다(실행은 이 파일이 아니라 프롬프트의 승인한 계획을 따른다). 경로에 링크가 끼어 있으면 던진다.
   */
  rewritePlanMd(exp: ExperimentRow): void {
    writeInside(this.#projects.requireFolder(exp.projectId).root, `${experimentDir(exp)}/plan.md`, renderPlan(exp));
  }

  /** 승인: `PLANNED` -> `APPROVED`. Windows 에서는 이유를 담아 거부한다. 실행 접수는 부르는 쪽이 한다. */
  approve(id: number): ExperimentRow {
    const blocked = this.runBlockedReason();
    if (blocked !== null) {
      throw new InputError(blocked);
    }
    const row = this.get(id);
    this.#projects.requireFolder(row.projectId);
    this.#transition(row, 'APPROVED');
    return this.#set(row, { status: 'APPROVED' });
  }

  /** 피드백을 받을 수 있는가(계획 단계만). */
  checkFeedback(id: number, text: string): ExperimentRow {
    const row = this.get(id);
    if (text.trim() === '') {
      throw new InputError('피드백을 입력해 주세요.');
    }
    if (row.status !== 'PLANNED') {
      throw new InputError(`계획 단계(PLANNED)의 실험에만 피드백을 줄 수 있습니다. 지금: ${row.status}`);
    }
    return row;
  }

  /** 실행 시작: `APPROVED` -> `RUNNING`. 이때의 git 커밋과 OS, 판정 기준이 확정돼 있었는지를 적는다(결과를 본 뒤에는 바꾸지 않는다). */
  markRunning(id: number, runJobId: number, criteria: readonly string[] = []): ExperimentRow {
    const row = this.get(id);
    this.#transition(row, 'RUNNING');
    const runInfo = this.#runInfo(this.#projects.requireFolder(row.projectId).root);
    return this.#set(row, {
      status: 'RUNNING',
      runJobId,
      runInfo,
      purpose: criteria.length > 0 ? 'judge' : 'explore',
      criteria: [...criteria],
      startedAt: new Date(),
      finishedAt: null,
    });
  }

  /** 실행 작업을 접수했다(줄 선 동안의 중단도 실험에 반영하려고 작업 id 를 먼저 적는다). */
  noteRunJob(id: number, runJobId: number): void {
    this.#db.update(experiment).set({ runJobId }).where(eq(experiment.id, id)).run();
  }

  setSession(id: number, sessionId: string): void {
    this.#db.update(experiment).set({ sessionId }).where(eq(experiment.id, id)).run();
  }

  /**
   * 결과 기록(`record_experiment_result`): `RUNNING` 실험만. 만든 파일은 실제 경로가 프로젝트 폴더 안에 있고 있는 파일이어야 한다.
   * 저장은 프로젝트 폴더 기준 경로로 한다. 기록을 남긴 뒤 실험 폴더에 `result.md` 를 쓴다(못 쓰면 이유를 돌려준다).
   */
  recordResult(projectId: number, input: ResultInput, jobId: number | null = null, expected: number | null = null): RecordedResult {
    if (expected !== null && input.experimentId !== expected) {
      throw new InputError(`이 실행의 실험은 id ${expected} 입니다(받은 id ${input.experimentId}).`);
    }
    const row = this.inProject(projectId, input.experimentId);
    if (row.status !== 'RUNNING') {
      throw new InputError(`실행 중(RUNNING)인 실험에만 결과를 기록합니다. 지금: ${row.status}`);
    }
    const root = this.#projects.requireFolder(projectId).root;
    const dir = experimentDir(row);
    const artifacts = input.artifacts.map((p) => artifactPath(root, dir, p));
    const status: ExperimentStatus = input.status === 'SUCCESS' ? 'DONE' : 'FAILED';
    const out = this.#set(
      row,
      {
        status,
        metrics: input.metrics.map((m) => ({ name: m.name.trim(), value: m.value, unit: m.unit?.trim() || null })),
        artifacts: [...new Set(artifacts)],
        conclusion: input.conclusion.trim(),
        verdict: input.verdict,
        verdictBy: 'CLAUDE',
        reproduction: cleanReproduction(input.reproduction),
        finishedAt: new Date(),
      },
      jobId,
    );
    return { row: out, fileError: this.#writeResult(out) };
  }

  /**
   * 사람이 판정을 고친다(실험 상세). 끝난 실험(`DONE`, `FAILED`)만. `result.md` 도 다시 쓴다.
   * 파일을 못 쓰면 기록은 고친 채로 두고 로그에 남긴다.
   */
  setVerdict(id: number, verdict: Verdict): ExperimentRow {
    const row = this.get(id);
    if (row.status !== 'DONE' && row.status !== 'FAILED') {
      throw new InputError(`끝난 실험(완료, 실패)에만 판정을 적습니다. 지금: ${row.status}`);
    }
    const out = this.#set(row, { verdict, verdictBy: 'USER' });
    this.#writeResult(out);
    return out;
  }

  /** 검증을 접수했다. 결과를 낸 실험만 받는다. */
  startCheck(id: number): ExperimentRow {
    const row = this.get(id);
    if (row.status !== 'DONE') {
      throw new InputError(`끝난 실험(완료)만 검증합니다. 지금: ${row.status}`);
    }
    return this.#set(row, { checked: { state: 'PENDING', metrics: [], verdict: null, note: '', at: Date.now() } });
  }

  /** 검증 기록(`save_experiment_check`). 기록한 지표마다 하나씩 있어야 한다. */
  saveCheck(id: number, input: CheckInput, jobId: number | null): ExperimentRow {
    const row = this.get(id);
    if (row.checked?.state !== 'PENDING') {
      throw new InputError('검증 기록은 한 번만 남깁니다.');
    }
    return this.#set(row, { checked: checkedResult(row.metrics ?? [], input) }, jobId);
  }

  /** 검증이 기록 없이 끝났다. */
  closeCheck(id: number, reason: string): void {
    const row = this.get(id);
    if (row.checked?.state === 'PENDING') {
      this.#set(row, { checked: { ...row.checked, state: 'BLOCKED', note: reason } });
    }
  }

  /** 내 메모(사람이 실험 상세에서 적는다). 빈 글이면 지운다. 어느 상태에서든 적을 수 있다. */
  setMemo(id: number, memo: string): ExperimentRow {
    return this.#set(this.get(id), { memo: cleanMemo(memo) });
  }

  /** 끝난 실험의 `result.md` 를 기록에서 쓴다. 못 쓰면(폴더가 없거나 경로에 링크) 이유를 돌려주고 로그에 남긴다. */
  #writeResult(row: ExperimentRow): string | null {
    try {
      writeInside(this.#projects.requireFolder(row.projectId).root, resultMdPath(row), renderResult(row));
      return null;
    } catch (e) {
      const reason = `${resultMdPath(row)}를 쓰지 못했습니다: ${(e as Error).message}`;
      log.warn(`실험 ${row.id}: ${reason}`);
      return reason;
    }
  }

  /**
   * 실행 작업이 끝났는데 결과 기록이 없을 때(오류, 중단, 기록 없이 끝남) 상태를 맞춘다. 이미 끝난 실험은 그대로 둔다.
   */
  closeRun(id: number, status: 'FAILED' | 'ABORTED', reason: string): ExperimentRow {
    const row = this.get(id);
    if (!canTransition(row.status, status)) {
      return row;
    }
    const out = this.#set(row, { status, conclusion: row.conclusion ?? reason, finishedAt: new Date() });
    // 실행을 시작한 실험만 결과 파일을 남긴다(승인만 하고 줄에서 중단된 실험은 폴더에 남길 것이 없다)
    if (row.status === 'RUNNING') {
      this.#writeResult(out);
    }
    return out;
  }

  /** 계획 단계 실험을 버린다(실행하지 않을 계획). */
  discard(id: number): ExperimentRow {
    const row = this.get(id);
    if (row.status !== 'PLANNED') {
      throw new InputError(`계획 단계의 실험만 버릴 수 있습니다. 지금: ${row.status}`);
    }
    return this.#set(row, { status: 'ABORTED', finishedAt: new Date() });
  }

  #transition(row: ExperimentRow, to: ExperimentStatus): void {
    if (!canTransition(row.status, to)) {
      throw new InputError(`실험 ${row.no}은 ${row.status}에서 ${to}로 바꿀 수 없습니다.`);
    }
  }

  #set(row: ExperimentRow, values: Partial<typeof experiment.$inferInsert>, jobId: number | null = null): ExperimentRow {
    this.#db.update(experiment).set(values).where(eq(experiment.id, row.id)).run();
    this.#events.publish(row.projectId, 'experiment', row.id, jobId);
    return this.get(row.id);
  }
}

/** 재현 정보를 다듬는다: 빈 줄을 빼고 시드는 비면 null. */
function cleanReproduction(r: ResultInput['reproduction']): Reproduction {
  const keep = (items: readonly string[]) => items.map((s) => s.trim()).filter((s) => s !== '');
  const seed = r.seed?.trim() ?? '';
  return { commands: keep(r.commands), environment: keep(r.environment), seed: seed === '' ? null : seed };
}

/** 만든 파일 하나: 실험 폴더 기준(또는 프로젝트 기준, 절대) 경로를 프로젝트 기준 경로로. 밖이거나 없으면 이유를 담은 오류. */
function artifactPath(root: string, dir: string, given: string): string {
  const p = given.trim().replaceAll('\\', '/');
  const full = isAbsolute(p) ? p : p.startsWith(`${dir}/`) ? join(root, p) : join(root, dir, p);
  const rel = relativeInside(root, full);
  if (rel === null) {
    throw new InputError(`만든 파일은 프로젝트 폴더 안에 있어야 합니다: ${given}`);
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    throw new InputError(`만든 파일이 없습니다(실험 폴더 ${dir} 기준 상대 경로로 입력하세요): ${given}`);
  }
  return rel;
}
