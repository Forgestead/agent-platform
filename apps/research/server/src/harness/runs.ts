import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { hoursText, inHours } from '@forgestead/agent-core/auto/rules.ts';
import { log } from '@forgestead/agent-core/log.ts';

import { type Disturbance, RUN_KIND_LABELS, RUN_PURPOSE_LABELS, type RunKind, type RunPurpose, type SeriesLine } from '../api/harness.ts';
import type { HarnessRunRow } from '../db/schema.ts';
import type { MeasureGate } from '../machine/measure-gate.ts';
import { disturbances, type Probe } from '../machine/probe.ts';
import { type Executor, executorFrom, type RunHandle, type RunSpec } from './executor.ts';
import type { GitOps } from './git.ts';
import { buildCommand, type ExperimentProfile, EXPERIMENTS, parseProfiles, totalCells } from './governance.ts';
import { ReadySignal, untilReady } from './run-ready.ts';
import type { HarnessStore } from './store.ts';

/** 프로필에 결과 폴더 뿌리(`runRoot`)가 없을 때. `results/` 아래라 연구 저장소 훅의 원시 결과 규칙(R10)이 걸린다. */
export const DEFAULT_RUN_ROOT = 'results/agent-runs';
const POLL_MS = 5_000;
const REMOTE_POLL_MS = 15_000;
/** 측정하는 동안 방해를 보는 간격. 재는 일이 측정을 흔들지 않게 드물게 본다. */
const SAMPLE_MS = 60_000;
/** 바쁜 PC 와 꺼진 서버를 다시 보는 간격. */
const RETRY_MS = 2 * 60_000;
const MAX_DISTURBANCES = 50;
const MAX_POINTS = 400;
const STOPPED_BY_USER = '사람이 멈췄습니다.';

export interface RunServiceDeps {
  readonly store: HarnessStore;
  readonly git: GitOps;
  /** 로그를 둘 폴더(앱 홈 아래). */
  readonly logDir: string;
  /** 실행 위치를 바꿔 끼운다(시험). 없으면 설정 글에서 만든다. */
  readonly executor?: (setting: string) => Executor;
  readonly onFinished: (run: HarnessRunRow) => void;
  readonly gate: MeasureGate;
  readonly probe: Probe;
  readonly retryMs?: number;
  readonly sampleMs?: number;
  readonly now?: () => number;
}

/** 실행 하나를 돌리는 데 필요한 것. */
interface Launch {
  readonly executor: Executor;
  readonly spec: RunSpec;
  readonly kind: RunKind;
  readonly projectId: number;
  readonly profile: string;
  readonly ledger: { readonly path: string; readonly key: string } | null;
}

/** 실험 실행: 프로필로 명령을 만들고, 실행 위치에 맡기고, 진행과 결과 그래프를 읽는다. */
export class RunService {
  readonly #d: RunServiceDeps;
  readonly #waiting = new Map<number, ReadySignal>();
  readonly #active = new Map<number, RunHandle>();

  constructor(deps: RunServiceDeps) {
    this.#d = deps;
  }

  /** 지금 돌거나 시작을 기다리는 실행 수. */
  get activeCount(): number {
    return this.#active.size + this.#waiting.size;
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
    const kind = profile.kind ?? 'measure';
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
      kind,
      claims: input.claims,
      criteria: input.criteria,
      runDir,
      cwd: input.worktree,
      logPath: '',
      total: totalCells(profile, built.params),
    });
    const logPath = join(this.#d.logDir, `run-${row.id}.log`);
    const ready = this.#d.store.updateRun(row.id, { logPath });
    const spec: RunSpec = {
      runId: row.id,
      worktree: input.worktree,
      branch: input.branch,
      sha: input.sha,
      command: built.command,
      runDir,
      logPath,
    };
    const { progress } = profile;
    const ledger = progress === undefined ? null : { path: progress.ledger.replaceAll('{runDir}', runDir), key: progress.key ?? 'cellKey' };
    const signal = new ReadySignal();
    this.#waiting.set(row.id, signal);
    void this.#launch({ executor, spec, kind, projectId: input.projectId, profile: profile.id, ledger }, signal).catch((e: unknown) => {
      this.#waiting.delete(row.id);
      this.#finish(row.id, 'FAILED', null, `실행하지 못했습니다: ${(e as Error).message}`);
    });
    return ready;
  }

  /** 시작해도 될 때까지 기다렸다가 돌리고, 끝까지 지켜본다. */
  async #launch(run: Launch, signal: ReadySignal): Promise<void> {
    const { executor, spec, kind, ledger } = run;
    const id = spec.runId;
    const s = this.#d.store;
    const ready = await untilReady({
      kind,
      host: executor.host,
      gate: this.#d.gate,
      probe: this.#d.probe,
      retryMs: this.#d.retryMs ?? RETRY_MS,
      signal,
      closed: () => {
        const { measureHours } = s.settings(run.projectId);
        return inHours(measureHours, new Date()) || measureHours === null
          ? null
          : `측정 시간대(${hoursText(measureHours)})가 되면 시작합니다.`;
      },
      lastMs: s.lastDuration(run.projectId, run.profile),
      onWait: (wait) => {
        const before = s.run(id).wait;
        // PC 가 바빠 기다리는 동안 다시 볼 때마다 에이전트 대기로 오가면 같은 차례가 사라졌다 나타나 알림이 되풀이된다
        if (before?.text !== wait.text && !(before?.kind === 'machine' && wait.kind === 'agents')) {
          s.updateRun(id, { wait });
        }
      },
    });
    this.#waiting.delete(id);
    if (ready === null) {
      this.#finish(id, 'STOPPED', null, STOPPED_BY_USER);
      return;
    }
    const timers: ReturnType<typeof setInterval>[] = [];
    try {
      s.updateRun(id, { state: 'RUNNING', wait: null, machine: ready.machine, startedAt: new Date() });
      const handle = executor.start(spec);
      this.#active.set(id, handle);
      if (ledger !== null) {
        timers.push(setInterval(() => void this.#watch(run), executor.liveFiles ? POLL_MS : REMOTE_POLL_MS));
      }
      const seen = kind === 'measure' ? this.#sample(id, executor.host) : null;
      if (seen !== null) {
        timers.push(seen);
      }
      const exit = await handle.done;
      if (ledger !== null) {
        this.#progress(id, spec.worktree, ledger.path, ledger.key);
      }
      this.#active.delete(id);
      this.#finish(id, exit.error === STOPPED_BY_USER ? 'STOPPED' : exit.code === 0 ? 'DONE' : 'FAILED', exit.code, exit.error);
    } finally {
      this.#active.delete(id);
      timers.forEach(clearInterval);
      ready.release();
    }
  }

  #finish(id: number, state: 'DONE' | 'FAILED' | 'STOPPED', exitCode: number | null, error: string | null): void {
    const done = this.#d.store.updateRun(id, { state, exitCode, error, wait: null, endedAt: new Date() });
    try {
      this.#d.onFinished(done);
    } catch (e) {
      log.warn(`실험 실행 ${id} 뒤 처리 실패: ${(e as Error).message}`);
    }
  }

  /** 측정하는 동안 방해를 적는다. 표본 사이가 크게 벌어졌으면 PC 가 잠들었던 것이다. */
  #sample(id: number, host: string | null): ReturnType<typeof setInterval> {
    const every = this.#d.sampleMs ?? SAMPLE_MS;
    let last = Date.now();
    let talks = this.#d.gate.talks;
    return setInterval(() => {
      const now = Date.now();
      const found = now - last > every * 3 ? ['PC가 잠들었거나 멈춰 있었습니다.'] : [];
      last = now;
      if (host === null && this.#d.gate.talks > talks) {
        found.push('측정하는 동안 에이전트와 대화했습니다.');
        talks = this.#d.gate.talks;
      }
      void this.#d
        .probe(host)
        .then((machine) => this.#disturbed(id, now, [...found, ...(machine === null ? [] : disturbances(machine))]))
        .catch((e: unknown) => log.warn(`실험 실행 ${id} 의 PC 상태를 재지 못했습니다: ${(e as Error).message}`));
    }, every);
  }

  #disturbed(id: number, at: number, texts: readonly string[]): void {
    if (texts.length === 0 || !this.#active.has(id)) {
      return;
    }
    const before: readonly Disturbance[] = this.#d.store.run(id).disturbances ?? [];
    this.#d.store.updateRun(id, { disturbances: [...before, ...texts.map((text) => ({ at, text }))].slice(0, MAX_DISTURBANCES) });
  }

  /** 도는 중의 진행. 원격이면 원장을 가져와 읽는다. */
  async #watch({ executor, spec, ledger }: Launch): Promise<void> {
    if (ledger === null) {
      return;
    }
    if (executor.liveFiles) {
      this.#progress(spec.runId, spec.worktree, ledger.path, ledger.key);
      return;
    }
    const text = (await executor.read?.(ledger.path)) ?? null;
    if (text !== null && this.#active.has(spec.runId)) {
      this.#count(spec.runId, text, ledger.key);
    }
  }

  /** 멈춘다. 시작을 기다리던 실행이면 시작하지 않는다. */
  stop(runId: number): boolean {
    const waiting = this.#waiting.get(runId);
    if (waiting !== undefined) {
      waiting.cancel();
      return true;
    }
    const active = this.#active.get(runId);
    active?.stop();
    return active !== undefined;
  }

  /** PC 가 조용해지기를 기다리지 않고 시작한다. 서버에 연결되지 않은 것은 넘기지 못한다. */
  startNow(runId: number): boolean {
    const waiting = this.#waiting.get(runId);
    waiting?.force();
    return waiting !== undefined;
  }

  /** 원장의 서로 다른 칸 키 수 = 끝낸 칸 수. */
  #progress(runId: number, worktree: string, ledger: string, key: string): void {
    const path = join(worktree, ledger);
    if (!existsSync(path)) {
      return;
    }
    this.#count(runId, readFileSync(path, 'utf8'), key);
  }

  #count(runId: number, text: string, key: string): void {
    const keys = new Set<string>();
    for (const line of text.split('\n')) {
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
    const attempt = this.#d.store.attempt(run);
    const disturbed = run.disturbances ?? [];
    const progress = run.total === null ? `${run.done}칸 끝` : `${run.done}/${run.total}칸`;
    return [
      `실행 ${run.id} (${run.profile}): ${run.state}${run.exitCode === null ? '' : `, 종료 코드 ${run.exitCode}`}, ${progress}`,
      run.purpose === null
        ? ''
        : `목적: ${RUN_PURPOSE_LABELS[run.purpose]}${run.purpose === 'explore' ? '(지지나 반박의 근거로 쓰지 못한다)' : `, 판정 기준 ${(run.criteria ?? []).join(', ')}`}`,
      `같은 시험 ${attempt.total}번 가운데 ${attempt.no}번째(판정용 ${attempt.judged}번, 실패나 중지 ${attempt.failed}번)`,
      run.kind === null ? '' : `종류: ${RUN_KIND_LABELS[run.kind]}`,
      run.wait === null ? '' : `아직 시작하지 않았다: ${run.wait.text}`,
      disturbed.length === 0
        ? ''
        : `측정 중 방해 ${disturbed.length}번: ${disturbed
            .slice(0, 5)
            .map((d) => `${new Date(d.at).toISOString()} ${d.text}`)
            .join(' / ')}`,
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
   * 이 실행이 시작한 뒤 바뀐 것만 읽는다. 실행 폴더가 없어졌으면(작업 트리를 치웠으면) 옮겨 둔 원시 결과와 연구 폴더 본체에서 읽는다.
   */
  async series(runId: number, projectRoot: string): Promise<SeriesLine[]> {
    const run = this.#d.store.run(runId);
    const live = existsSync(run.cwd);
    const kept = run.taskId === null ? null : this.#d.store.task(run.taskId).kept;
    const places = live ? [run.cwd] : [...(kept !== null && existsSync(kept) ? [kept] : []), projectRoot];
    let profile: ExperimentProfile | undefined;
    try {
      profile = (await this.profiles(live ? run.cwd : projectRoot)).profiles.find((p) => p.id === run.profile);
    } catch {
      return [];
    }
    const series = profile?.series;
    if (series === undefined) {
      return [];
    }
    const pattern = series.files.replaceAll('{runDir}', run.runDir);
    const since = run.startedAt.getTime() - 1000;
    const seen = new Set<string>();
    const files = places
      .flatMap((base) =>
        [...new Bun.Glob(pattern).scanSync({ cwd: base, onlyFiles: true })]
          .filter((f) => !seen.has(f) && (pattern.includes(run.runDir) || statSync(join(base, f)).mtimeMs >= since))
          .map((f) => {
            seen.add(f);
            return join(base, f);
          }),
      )
      .sort();
    const lines = new Map<string, [number, number][]>();
    let t0 = Number.POSITIVE_INFINITY;
    const rows: Record<string, unknown>[] = [];
    for (const file of files.slice(0, 200)) {
      for (const line of readFileSync(file, 'utf8').split('\n')) {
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
