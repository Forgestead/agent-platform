import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import { RUN_PURPOSE_LABELS, type RunPurpose, type SeriesLine } from '../api/harness.ts';
import type { HarnessRunRow } from '../db/schema.ts';
import { type Executor, executorFrom, type RunHandle } from './executor.ts';
import type { GitOps } from './git.ts';
import { buildCommand, type ExperimentProfile, EXPERIMENTS, parseProfiles, totalCells } from './governance.ts';
import type { HarnessStore } from './store.ts';

/** 프로필에 결과 폴더 뿌리(`runRoot`)가 없을 때. `results/` 아래라 연구 저장소 훅의 원시 결과 규칙(R10)이 걸린다. */
export const DEFAULT_RUN_ROOT = 'results/agent-runs';
const POLL_MS = 5_000;
const MAX_POINTS = 400;

export interface RunServiceDeps {
  readonly store: HarnessStore;
  readonly git: GitOps;
  /** 로그를 둘 폴더(앱 홈 아래). */
  readonly logDir: string;
  /** 실행 위치를 바꿔 끼운다(시험). 없으면 설정 글에서 만든다. */
  readonly executor?: (setting: string) => Executor;
  readonly onFinished: (run: HarnessRunRow) => void;
  readonly now?: () => number;
}

interface Active {
  readonly handle: RunHandle;
  readonly timer: ReturnType<typeof setInterval> | null;
}

/** 실험 실행: 프로필로 명령을 만들고, 실행 위치에 맡기고, 진행과 결과 그래프를 읽는다. */
export class RunService {
  readonly #d: RunServiceDeps;
  readonly #active = new Map<number, Active>();

  constructor(deps: RunServiceDeps) {
    this.#d = deps;
  }

  /** 지금 도는 실행 수. */
  get activeCount(): number {
    return this.#active.size;
  }

  /** 앞 프로세스에서 돌던 실행은 끊긴 것으로 닫는다. */
  closeStale(): void {
    for (const run of this.#d.store.activeRuns()) {
      this.#d.store.updateRun(run.id, { state: 'FAILED', error: '서버를 다시 시작해 실행 추적이 끊겼습니다.', endedAt: new Date() });
    }
  }

  /** 연구 저장소 main 의 프로필(작업 브랜치가 고친 프로필은 쓰지 않는다: 프로필 변경은 사람 승인). */
  async profiles(worktree: string): Promise<{ profiles: ExperimentProfile[]; runRoot: string }> {
    const text = await this.#d.git.show(worktree, 'origin/main', EXPERIMENTS);
    if (text === null) {
      throw new Error(`연구 저장소 main에 ${EXPERIMENTS}가 없습니다. 실험 프로필을 먼저 정해야 합니다.`);
    }
    const runRoot = (JSON.parse(text) as { runRoot?: unknown }).runRoot;
    return { profiles: parseProfiles(text), runRoot: typeof runRoot === 'string' ? runRoot : DEFAULT_RUN_ROOT };
  }

  async start(input: {
    projectId: number;
    taskId: number | null;
    worktree: string;
    branch: string;
    sha: string;
    executorSetting: string;
    profile: string;
    purpose: RunPurpose;
    claims: string[];
    criteria: string[];
    params: Record<string, string>;
    push: () => Promise<void>;
  }): Promise<HarnessRunRow> {
    const { profiles, runRoot } = await this.profiles(input.worktree);
    const profile = profiles.find((p) => p.id === input.profile);
    if (profile === undefined) {
      throw new Error(`프로필 ${input.profile}이 없습니다. 있는 프로필: ${profiles.map((p) => p.id).join(', ')}`);
    }
    const stamp = new Date(this.#d.now?.() ?? Date.now()).toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const runDir = `${runRoot}/${stamp}-t${input.taskId ?? 0}-${profile.id}`;
    const built = buildCommand(profile, input.params, runDir);
    const executor = (this.#d.executor ?? executorFrom)(input.executorSetting);
    if (executor.needsPush) {
      await input.push();
    }
    mkdirSync(join(input.worktree, runDir), { recursive: true });
    const row = this.#d.store.addRun({
      projectId: input.projectId,
      taskId: input.taskId,
      profile: profile.id,
      params: built.params,
      command: built.command,
      executor: executor.id,
      purpose: input.purpose,
      claims: input.claims,
      criteria: input.criteria,
      runDir,
      cwd: input.worktree,
      logPath: '',
      total: totalCells(profile, built.params),
    });
    const logPath = join(this.#d.logDir, `run-${row.id}.log`);
    this.#d.store.updateRun(row.id, { logPath, state: 'RUNNING' });
    const handle = executor.start({
      runId: row.id,
      worktree: input.worktree,
      branch: input.branch,
      sha: input.sha,
      command: built.command,
      runDir,
      logPath,
    });
    const ledger = profile.progress?.ledger.replaceAll('{runDir}', runDir) ?? null;
    const timer =
      executor.liveFiles && ledger !== null
        ? setInterval(() => this.#progress(row.id, input.worktree, ledger, profile.progress?.key ?? 'cellKey'), POLL_MS)
        : null;
    this.#active.set(row.id, { handle, timer });
    void handle.done.then((exit) => {
      const active = this.#active.get(row.id);
      if (active?.timer != null) {
        clearInterval(active.timer);
      }
      this.#active.delete(row.id);
      if (ledger !== null) {
        this.#progress(row.id, input.worktree, ledger, profile.progress?.key ?? 'cellKey');
      }
      const state = exit.error === '사람이 멈췄습니다.' ? 'STOPPED' : exit.code === 0 ? 'DONE' : 'FAILED';
      const done = this.#d.store.updateRun(row.id, { state, exitCode: exit.code, error: exit.error, endedAt: new Date() });
      try {
        this.#d.onFinished(done);
      } catch (e) {
        log.warn(`실험 실행 ${row.id} 뒤 처리 실패: ${(e as Error).message}`);
      }
    });
    return this.#d.store.run(row.id);
  }

  stop(runId: number): boolean {
    const active = this.#active.get(runId);
    if (active === undefined) {
      return false;
    }
    active.handle.stop();
    return true;
  }

  /** 원장의 서로 다른 칸 키 수 = 끝낸 칸 수. */
  #progress(runId: number, worktree: string, ledger: string, key: string): void {
    const path = join(worktree, ledger);
    if (!existsSync(path)) {
      return;
    }
    const keys = new Set<string>();
    for (const line of readFileSync(path, 'utf8').split('\n')) {
      try {
        const value = (JSON.parse(line) as Record<string, unknown>)[key];
        if (value !== undefined) {
          keys.add(String(value));
        }
      } catch {
        // 쓰는 중인 마지막 줄
      }
    }
    if (this.#d.store.run(runId).done !== keys.size) {
      this.#d.store.updateRun(runId, { done: keys.size });
    }
  }

  /** Claude 에게 돌려줄 상태 글: 목적, 상태, 진행, 로그 끝(`tailLines` 가 0 이면 뺀다). */
  statusText(runId: number, tailLines = 30): string {
    const run = this.#d.store.run(runId);
    const progress = run.total === null ? `${run.done}칸 끝` : `${run.done}/${run.total}칸`;
    return [
      `실행 ${run.id} (${run.profile}): ${run.state}${run.exitCode === null ? '' : `, 종료 코드 ${run.exitCode}`}, ${progress}`,
      run.purpose === null
        ? ''
        : `목적: ${RUN_PURPOSE_LABELS[run.purpose]}${run.purpose === 'explore' ? '(지지나 반박의 근거로 쓰지 못한다)' : `, 판정 기준 ${(run.criteria ?? []).join(', ')}`}`,
      `결과 폴더: ${run.runDir}`,
      run.error === null ? '' : `오류: ${run.error}`,
      ...(tailLines === 0 ? [] : ['로그 끝:', this.logTail(runId, tailLines)]),
    ]
      .filter((l) => l !== '')
      .join('\n');
  }

  logTail(runId: number, lines = 200): string {
    const run = this.#d.store.run(runId);
    if (run.logPath === '' || !existsSync(run.logPath)) {
      return '(로그 없음)';
    }
    const text = readFileSync(run.logPath, 'utf8');
    return text.split('\n').slice(-lines).join('\n');
  }

  /**
   * 결과 그래프: 프로필의 series 파일(JSONL)에서 그룹(노드)마다 지표 시계열을 읽는다. 고정 이름 파일(`{runDir}` 없는 꼴)은
   * 이 실행이 시작한 뒤 바뀐 것만 읽는다. 실행 폴더가 없어졌으면(작업 트리를 치웠으면) 연구 폴더 본체에서 읽는다.
   */
  async series(runId: number, projectRoot: string): Promise<SeriesLine[]> {
    const run = this.#d.store.run(runId);
    const base = existsSync(run.cwd) ? run.cwd : projectRoot;
    let profile: ExperimentProfile | undefined;
    try {
      profile = (await this.profiles(base)).profiles.find((p) => p.id === run.profile);
    } catch {
      return [];
    }
    const series = profile?.series;
    if (series === undefined) {
      return [];
    }
    const pattern = series.files.replaceAll('{runDir}', run.runDir);
    const since = run.startedAt.getTime() - 1000;
    const files = [...new Bun.Glob(pattern).scanSync({ cwd: base, onlyFiles: true })]
      .filter((f) => pattern.includes(run.runDir) || statSync(join(base, f)).mtimeMs >= since)
      .sort();
    const lines = new Map<string, [number, number][]>();
    let t0 = Number.POSITIVE_INFINITY;
    const rows: Record<string, unknown>[] = [];
    for (const file of files.slice(0, 200)) {
      for (const line of readFileSync(join(base, file), 'utf8').split('\n')) {
        if (line.trim() === '') {
          continue;
        }
        try {
          const row = JSON.parse(line) as Record<string, unknown>;
          const t = Number(row[series.time]);
          if (Number.isFinite(t)) {
            t0 = Math.min(t0, t);
            rows.push(row);
          }
        } catch {
          // 쓰는 중인 줄
        }
      }
    }
    for (const row of rows) {
      const t = Number(row[series.time]) - t0;
      const group = String(row[series.group] ?? '전체');
      for (const metric of series.metrics) {
        const v = row[metric];
        if (typeof v === 'number' && Number.isFinite(v)) {
          const k = `${group}\u0000${metric}`;
          const pts = lines.get(k) ?? [];
          pts.push([Math.round(t * 10) / 10, v]);
          lines.set(k, pts);
        }
      }
    }
    return [...lines.entries()].map(([k, pts]) => {
      const [group, metric] = k.split('\u0000');
      pts.sort((a, b) => a[0] - b[0]);
      return { group: group ?? '', metric: metric ?? '', points: downsample(pts, MAX_POINTS) };
    });
  }
}

/** 점이 많으면 고르게 솎는다(처음과 끝은 남긴다). */
export function downsample(points: readonly (readonly [number, number])[], max: number): (readonly [number, number])[] {
  if (points.length <= max) {
    return [...points];
  }
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)] as readonly [number, number]);
}
