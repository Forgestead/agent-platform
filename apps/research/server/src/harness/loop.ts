import type { AutoGate } from '@forgestead/agent-core/auto/pace.ts';
import { dayStart, hoursText, inHours, validHours } from '@forgestead/agent-core/auto/rules.ts';
import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import {
  type AutoMode,
  CHANGE_AFTER,
  type GovernanceView,
  type HourRange,
  type LoopHold,
  type LoopView,
  MAX_DAILY_ROUNDS,
  ROUND_OUTCOME_LABELS,
  type RoundView,
} from '../api/harness.ts';
import type { HarnessRoundRow, HarnessTaskRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import { type HarnessContext, mainSnapshot } from './agent-run.ts';
import { claimStatuses } from './claim-status.ts';
import { targetClaims } from './goal.ts';
import { hasGovernance } from './governance.ts';
import { claimMarks, claimResults, roundOutcome, settled } from './loop-progress.ts';
import { type ResultAsk, resultAsks } from './results.ts';
import type { RoundStore } from './round-store.ts';
import { StuckClaims } from './stuck.ts';

export interface LoopDeps {
  readonly c: HarnessContext;
  readonly rounds: RoundStore;
  /** 진행 에이전트에게 다음 일을 고르게 한다. */
  readonly choose: (projectId: number, round: HarnessRoundRow) => Job;
  /** 쉬는 동안 미뤄 둔 작업을 이어 간다. */
  readonly wake: (projectId: number) => void;
  /** 연구의 결과를 정할 때가 됐다. */
  readonly ask: (projectId: number, ask: ResultAsk) => void;
  readonly now?: () => number;
  /** 통합 화면의 배분 */
  readonly pace: Pick<AutoGate, 'hold'>;
}

/** 고르기가 실패하면 이만큼 쉬고 다시 해 본다. */
const RETRY_MS = 30 * 60_000;
const RECENT = 5;

/**
 * 연구가 스스로 도는 흐름. 한 바퀴는 「다음 일 고르기 -> 작업 -> 독립 검증 -> 기록 -> 진전 판단」이고, 끝나면 다음 바퀴를 시작한다.
 *
 * - 시작하는 때는 서버가 정한다: 하루 한도, 시간대, 사용량 한도, 일시정지. 무엇을 할지만 진행 에이전트가 고른다.
 * - 진전은 기준 문서와 검증 기록으로 잰다(`loop-progress.ts`). 같은 주장에서 진전 없이 세 바퀴를 돌면 그 주장을 멈추고 사람에게 묻는다.
 * - 한 연구의 판단은 차례로 한다({@link touched}). 겹쳐 시작하지 않는다.
 */
export class ResearchLoop {
  readonly #d: LoopDeps;
  readonly #chains = new Map<number, Promise<void>>();

  /** 진전이 없어 멈춘 주장. */
  readonly stuck: StuckClaims;

  constructor(deps: LoopDeps) {
    this.#d = deps;
    this.stuck = new StuckClaims(deps.c.store, deps.rounds);
  }

  #now(): Date {
    return new Date(this.#d.now?.() ?? Date.now());
  }

  view(projectId: number): LoopView {
    const s = this.#d.c.store.settings(projectId);
    const rounds = this.#d.rounds.list(projectId, 100);
    const open = rounds.find((r) => r.state !== 'DONE');
    return {
      mode: s.auto,
      dailyRounds: s.dailyRounds,
      usedToday: this.#d.rounds.usedSince(projectId, dayStart(this.#now())),
      hours: s.hours,
      measureHours: s.measureHours,
      current: open === undefined ? null : this.#roundView(open),
      hold: s.auto === 'ON' && open === undefined ? this.#hold(projectId) : null,
      next: rounds.find((r) => r.next.length > 0)?.next ?? [],
      recent: rounds
        .filter((r) => r.state === 'DONE' && r.outcome !== 'idle')
        .slice(0, RECENT)
        .map((r) => this.#roundView(r)),
      heldClaims: this.stuck.blocked(projectId).held,
      activeRuns: this.#d.c.store.activeRuns().filter((r) => r.projectId === projectId).length,
    };
  }

  #roundView(r: HarnessRoundRow): RoundView {
    return {
      id: r.id,
      no: r.no,
      trigger: r.trigger,
      state: r.state,
      reason: r.reason,
      claims: r.claims,
      tasks: r.taskIds.map((id) => ({ id, title: this.#d.c.store.task(id).title })),
      outcome: r.outcome,
      outcomeLabel: r.outcome === null ? null : ROUND_OUTCOME_LABELS[r.outcome],
      startedAt: r.startedAt.getTime(),
      endedAt: r.endedAt?.getTime() ?? null,
    };
  }

  // ── 사람의 조작

  /** 시작, 재개. 쉬는 동안 미룬 작업부터 이어 간다. */
  start(projectId: number): void {
    if (!hasGovernance(this.#d.c.projects.requireFolder(projectId).root)) {
      throw new InputError(
        '기준 문서(governance/charter.md)가 있어야 자동으로 진행할 수 있습니다. 「새 연구 시작하기」에서 먼저 방향을 정하세요.',
      );
    }
    this.#d.c.store.updateSettings(projectId, { auto: 'ON' });
    this.#d.wake(projectId);
    this.touched(projectId);
  }

  /** 새 일을 시작하지 않는다. 하던 일은 끝낸다. `stopRuns` 면 도는 실험도 중단한다. */
  pause(projectId: number, stopRuns: boolean): void {
    this.#d.c.store.updateSettings(projectId, { auto: 'PAUSED' });
    if (stopRuns) {
      for (const run of this.#d.c.store.activeRuns().filter((r) => r.projectId === projectId)) {
        this.#d.c.runs.stop(run.id);
      }
    }
  }

  /** 하루 한도나 시간대를 넘겨 한 바퀴만 더 돈다. */
  async once(projectId: number): Promise<void> {
    if (this.#d.c.store.settings(projectId).auto !== 'ON') {
      throw new ConflictError('자동 진행을 먼저 시작하세요.');
    }
    await this.#queue(projectId, () => this.#next(projectId, true));
  }

  configure(
    projectId: number,
    patch: { readonly dailyRounds?: number; readonly hours?: HourRange | null; readonly measureHours?: HourRange | null },
  ): void {
    const n = patch.dailyRounds;
    if (n !== undefined && (!Number.isInteger(n) || n < 1 || n > MAX_DAILY_ROUNDS)) {
      throw new InputError(`하루 한도는 1에서 ${MAX_DAILY_ROUNDS} 사이의 정수로 적어 주세요.`);
    }
    for (const range of [patch.hours, patch.measureHours]) {
      if (range != null && !validHours(range)) {
        throw new InputError('시간대는 0시에서 23시 사이로 선택해 주세요.');
      }
    }
    this.#d.c.store.updateSettings(projectId, patch);
    this.touched(projectId);
  }

  /** 멈춘 주장을 다시 시작한다. */
  release(projectId: number, claim: string): void {
    this.stuck.release(projectId, claim, this.#now());
    this.#d.c.store.addMessage(projectId, 'system', `연구자가 멈췄던 주장 ${claim}을 다시 시작했습니다.`);
    this.touched(projectId);
  }

  // ── 흐름

  /** 작업이 끝났거나 사람이 결정했다: 끝난 바퀴를 닫고, 시작할 수 있으면 다음 바퀴를 시작한다. */
  touched(projectId: number): void {
    void this.#queue(projectId, async () => {
      await this.#settle(projectId);
      await this.#next(projectId, false);
    });
  }

  #queue(projectId: number, work: () => Promise<void>): Promise<void> {
    const next = (this.#chains.get(projectId) ?? Promise.resolve()).then(work).catch((e: unknown) => {
      log.warn(`연구 ${projectId} 의 자동 진행: ${(e as Error).message}`);
    });
    this.#chains.set(projectId, next);
    return next;
  }

  async idle(): Promise<void> {
    await Promise.all(this.#chains.values());
  }

  /** 때가 되기를 기다리던 연구를 다시 본다(하루가 바뀜, 시간대, 사용량 한도 풀림). */
  tick(): void {
    for (const id of this.#d.c.store.autoProjects()) {
      this.touched(id);
    }
  }

  /** 기동: 고르다가 끊긴 바퀴는 없던 것으로 한다. */
  recover(): void {
    for (const id of this.#d.c.store.autoProjects()) {
      this.clean(id);
      this.touched(id);
    }
  }

  /** 고르다가 끊긴 바퀴를 없앤다. */
  clean(projectId: number): void {
    for (const round of this.#d.rounds.open(projectId)) {
      if (round.state === 'CHOOSING' && !this.#choosing(projectId)) {
        this.#d.rounds.remove(round);
      }
    }
  }

  #choosing(projectId: number): boolean {
    return this.#d.c.jobStore.list({ scope: String(projectId), kinds: ['H_MANAGER'], statuses: ['QUEUED', 'RUNNING'] }).length > 0;
  }

  /** 다음 바퀴를 시작하지 않는 까닭(한 번 더 돌리기는 한도와 시간대, 할 일 없음을 넘긴다). */
  #hold(projectId: number): { readonly kind: LoopHold; readonly text: string } | null {
    const { c, rounds } = this.#d;
    const s = c.store.settings(projectId);
    const now = this.#now();
    const pausedUntil = c.queue.status().pausedUntil;
    if (pausedUntil !== null) {
      return { kind: 'usage', text: 'Claude 사용량 한도에 도달했습니다. 한도가 풀리면 이어 갑니다.' };
    }
    const shell = this.#d.pace.hold();
    if (shell !== null) {
      return { kind: `shell-${shell.kind}`, text: shell.text };
    }
    const used = rounds.usedSince(projectId, dayStart(now));
    if (used >= s.dailyRounds) {
      return { kind: 'limit', text: `오늘 한도 ${s.dailyRounds}번을 모두 썼습니다. 내일 이어 갑니다.` };
    }
    if (s.hours !== null && !inHours(s.hours, now)) {
      return { kind: 'hours', text: `정해 둔 시간대(${hoursText(s.hours)})에 이어 갑니다.` };
    }
    const last = rounds.list(projectId, 1)[0];
    const ended = last?.endedAt?.getTime() ?? 0;
    if (
      (last?.outcome === 'idle' || last?.outcome === 'failed') &&
      ended >= dayStart(now).getTime() &&
      c.store.lastNews(projectId) <= (last.seen ?? 0)
    ) {
      if (last.outcome === 'idle') {
        return { kind: 'idle', text: '지금 할 수 있는 일이 없습니다. 결정할 것을 정하거나 새 결과가 나오면 이어 갑니다.' };
      }
      if (now.getTime() - ended < RETRY_MS) {
        return { kind: 'failed', text: '다음 할 일을 정하지 못했습니다. 잠시 뒤 다시 시도합니다.' };
      }
    }
    return null;
  }

  async #next(projectId: number, force: boolean): Promise<void> {
    const { c, rounds } = this.#d;
    const s = c.store.settings(projectId);
    if (s.auto !== 'ON' || rounds.open(projectId).length > 0 || this.#choosing(projectId) || this.#busy(projectId, s.autoMerge)) {
      return;
    }
    const hold = this.#hold(projectId);
    if (hold !== null && (!force || hold.kind === 'usage')) {
      return;
    }
    const round = rounds.add({ projectId, trigger: 'auto', state: 'CHOOSING', next: [], claims: [], taskIds: [], startedAt: this.#now() });
    this.#d.choose(projectId, round);
  }

  /** 사람이 시킨 일까지 포함해 아직 도는 작업이 있는가. */
  #busy(projectId: number, autoMerge: boolean): boolean {
    return this.#d.c.store.tasks(projectId, 200).some((t) => !settled(t.state, autoMerge));
  }

  /** 진행 에이전트의 차례가 끝났다. 맡긴 일이 있으면 그 일이 끝날 때까지 한 바퀴다. `round` 가 없으면 사람이 시킨 일이다. */
  async chosen(
    projectId: number,
    round: HarnessRoundRow | null,
    tasks: readonly HarnessTaskRow[],
    plan: { readonly reason: string; readonly next: readonly string[] },
    snap: GovernanceView,
  ): Promise<void> {
    if (tasks.length === 0) {
      if (round !== null) {
        this.#d.rounds.update(round, {
          state: 'DONE',
          outcome: 'idle',
          next: [...plan.next],
          seen: this.#d.c.store.lastNews(projectId),
          endedAt: this.#now(),
        });
      }
      return;
    }
    const claims = [...new Set(tasks.flatMap((t) => targetClaims(snap, t.claims)))].filter((id) => id !== 'CC');
    const row =
      round ?? this.#d.rounds.add({ projectId, trigger: 'user', state: 'WORKING', next: [], claims, taskIds: [], startedAt: this.#now() });
    this.#mark(projectId, snap);
    this.#d.rounds.update(row, {
      state: 'WORKING',
      reason: plan.reason,
      next: [...plan.next],
      claims,
      taskIds: tasks.map((t) => t.id),
      before: claimMarks(snap, this.#d.c.store.verifiedDigests(projectId), claims),
    });
  }

  /** 고르기가 실패했다. */
  failed(round: HarnessRoundRow): void {
    this.#d.rounds.update(round, {
      state: 'DONE',
      outcome: 'failed',
      seen: this.#d.c.store.lastNews(round.projectId),
      endedAt: this.#now(),
    });
  }

  /** 맡긴 일이 모두 끝난 바퀴를 닫고 진전을 잰다. */
  async #settle(projectId: number): Promise<void> {
    const { c, rounds } = this.#d;
    const { autoMerge } = c.store.settings(projectId);
    for (const round of rounds.open(projectId)) {
      const tasks = round.taskIds.map((id) => c.store.task(id));
      if (round.state !== 'WORKING' || !tasks.every((t) => settled(t.state, autoMerge))) {
        continue;
      }
      const { root } = c.projects.requireFolder(projectId);
      // 방금 병합한 것까지 본다. 받지 못하면(연결 끊김) 가진 것으로 잰다
      await c.git.fetchMain(root).catch((e: unknown) => log.warn(`연구 ${projectId} 의 main 을 받지 못했습니다: ${(e as Error).message}`));
      const snap = await mainSnapshot(c, root);
      this.#mark(projectId, snap);
      const after = claimMarks(snap, c.store.verifiedDigests(projectId), round.claims);
      const results = claimResults(
        round.before ?? {},
        after,
        tasks.map((t) => ({ role: t.role, state: t.state, claims: targetClaims(snap, t.claims) })),
      );
      rounds.update(round, { state: 'DONE', results, outcome: roundOutcome(results), endedAt: this.#now() });
      this.stuck.ask(projectId, round.claims, snap);
      for (const ask of resultAsks(round.before ?? {}, claimStatuses(snap, c.store.verifiedDigests(projectId), []))) {
        this.#d.ask(projectId, ask);
      }
    }
  }

  /** 주장마다의 지금 기록을 남긴다. 일지가 언제 바뀌었는지 안다. */
  #mark(projectId: number, snap: GovernanceView): void {
    const { c } = this.#d;
    const ids = snap.charter.map((e) => e.id).filter((id) => id !== 'CC');
    c.marks.record(projectId, claimMarks(snap, c.store.verifiedDigests(projectId), ids), this.#now());
  }

  /** 진행 에이전트에게 주는 지금 상태: 주장별 현황, 진전 없는 시도, 최근 바퀴. 숫자는 서버가 센다. */
  brief(projectId: number, snap: GovernanceView): string {
    const { c, rounds } = this.#d;
    const { asking, held } = this.stuck.blocked(projectId);
    const claims = claimStatuses(snap, c.store.verifiedDigests(projectId), c.store.trials(projectId)).map((s) => {
      const n = this.stuck.count(projectId, s.id);
      const note = asking.includes(s.id)
        ? '연구자의 결정을 기다림(맡기지 않는다)'
        : held.includes(s.id)
          ? '연구자가 멈춤(맡기지 않는다)'
          : n >= CHANGE_AFTER
            ? `${n}바퀴째 진전 없음: 아래 방법을 되풀이하지 말고 다른 방법으로 한다\n${this.stuck
                .attempts(projectId, s.id)
                .map((l) => `  ${l}`)
                .join('\n')}`
            : '';
      return `- ${s.id} ${s.title}: 지지 ${s.support.total}(검증 ${s.support.verified}), 반박 ${s.refute.total}(검증 ${s.refute.verified}), 미확정 ${s.open}, 확정된 기준 ${s.criteria.length === 0 ? '없음' : s.criteria.join(', ')}, 실험 ${s.trials}번(판정용 ${s.judged}번)${note === '' ? '' : `. ${note}`}`;
    });
    const recent = rounds
      .list(projectId, 20)
      .filter((r) => r.state === 'DONE' && r.taskIds.length > 0)
      .slice(0, RECENT)
      .map((r) => `- ${r.reason.replace(/\s+/g, ' ')} (${r.outcome === null ? '' : ROUND_OUTCOME_LABELS[r.outcome]})`);
    return [
      `주장별 현황(서버가 셌다):\n${claims.length === 0 ? '- 없음' : claims.join('\n')}`,
      `최근에 고른 일:\n${recent.length === 0 ? '- 없음' : recent.join('\n')}`,
    ].join('\n');
  }

  mode(projectId: number): AutoMode {
    return this.#d.c.store.settings(projectId).auto;
  }
}
