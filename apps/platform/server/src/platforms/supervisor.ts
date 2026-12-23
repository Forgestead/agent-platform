import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import { ConflictError, NotFoundError } from '@forgestead/agent-core/http/respond.ts';
import { EXIT_RESTART } from '@forgestead/agent-core/http/system-control.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { findPlatform, type PeerOptions, type RunningPlatform } from '@forgestead/agent-core/platform/peers.ts';
import { killTree } from '@forgestead/agent-core/platform/process-tree.ts';
import { ENV_SHELL_RUN_MODE } from '@forgestead/agent-core/platform/run-mode.ts';
import { sleep } from '@forgestead/agent-core/platform/sleep.ts';

import type { PlatformView, RunState } from '../api/platforms.ts';
import type { Notices } from '../notices.ts';
import type { SettingsStore } from '../settings.ts';
import { OutputTail } from './output-tail.ts';
import type { FindProgram } from './programs.ts';

/** 기다리는 시간. 시험에서 줄인다. */
export interface Timing {
  /** 떠 있는지 다시 보는 간격 */
  readonly watchMs: number;
  /** 켜는 중에 다 떴는지 보는 간격 */
  readonly pollMs: number;
  readonly startLimitMs: number;
  readonly stopLimitMs: number;
  /** 거듭 꺼질 때 다시 띄우기 전의 기다림. 다 쓰면 실패로 둔다. */
  readonly backoffMs: readonly number[];
  /** 이만큼 잘 떠 있었으면 거듭 꺼진 것으로 치지 않는다 */
  readonly settledMs: number;
}

export const TIMING: Timing = {
  watchMs: 3_000,
  pollMs: 200,
  startLimitMs: 90_000,
  // 플랫폼의 정리 상한(core `SHUTDOWN_DEADLINE_MS` 15초)보다 길게
  stopLimitMs: 20_000,
  backoffMs: [1_000, 3_000, 10_000],
  settledMs: 120_000,
};

export interface SupervisorDeps {
  readonly find: FindProgram;
  readonly peers: PeerOptions;
  readonly settings: SettingsStore;
  readonly notices: Notices;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timing?: Timing;
}

/** 실행 파일을 바꾸는 일({@link Supervisor.replace}) */
export interface Replacement {
  readonly apply: () => Promise<void>;
  /** 앞의 것으로 되돌린다. 되돌릴 것이 없으면 null */
  readonly undo: (() => Promise<void>) | null;
  /** 꺼져 있었어도 바꾼 뒤 켠다 */
  readonly start: boolean;
}

type Child = ReturnType<typeof Bun.spawn>;

interface Unit {
  readonly id: PlatformId;
  readonly name: string;
  readonly label: string;
  state: RunState;
  running: RunningPlatform | null;
  child: Child | null;
  readonly output: OutputTail;
  error: string | null;
  crashes: number;
  runningSince: number;
  /** 켜기, 끄기가 겹치지 않게 차례로 한다 */
  queue: Promise<unknown>;
  /** 기다리는 중인 재시작을 끊는다 */
  retry: AbortController | null;
}

/**
 * 플랫폼을 켜고 끄고 지켜본다. 플랫폼은 서로 다른 프로세스라 하나가 죽어도 나머지와 틀은 그대로다.
 *
 * - 떠 있는지는 알림 파일과 확인 호출(core `findPlatform`)로만 안다. 그래서 사람이 따로 띄운 것도 그대로 이어받고
 *   (`external`), 포트는 플랫폼이 정한 대로 쓴다.
 * - 종료 코드 10 은 화면의 「재시작」이라 바로 다시 띄운다. 0 은 화면에서 끈 것이라 그대로 둔다. 그 밖은 간격을 늘려 다시 띄운다.
 * - 한 번도 다 뜨지 못하고 꺼지면 다시 띄우지 않는다. 설정 오류나 포트 충돌은 기다린다고 낫지 않는다.
 */
export class Supervisor {
  readonly #units: ReadonlyMap<PlatformId, Unit>;
  readonly #deps: SupervisorDeps;
  readonly #timing: Timing;
  readonly #closing = new AbortController();
  #watching: Promise<void> | null = null;

  constructor(deps: SupervisorDeps) {
    this.#deps = deps;
    this.#timing = deps.timing ?? TIMING;
    this.#units = new Map(
      PLATFORMS.map(({ id, name, label }) => [
        id,
        {
          id,
          name,
          label,
          state: deps.find(id) === null ? 'missing' : 'stopped',
          running: null,
          child: null,
          output: new OutputTail(),
          error: null,
          crashes: 0,
          runningSince: 0,
          queue: Promise.resolve(),
          retry: null,
        },
      ]),
    );
  }

  /** 떠 있는 것을 이어받고, 활성화한 것을 켠다. 다 뜰 때까지 기다리지 않는다. */
  async open(): Promise<void> {
    await this.refresh();
    this.#watching = this.#watch();
    for (const u of this.#units.values()) {
      if (u.state === 'stopped' && this.#enabled(u.id)) {
        void this.start(u.id);
      }
    }
  }

  list(): PlatformView[] {
    return [...this.#units.values()].map((u) => this.view(u.id));
  }

  view(id: PlatformId): PlatformView {
    const u = this.#unit(id);
    return {
      id: u.id,
      name: u.name,
      label: u.label,
      state: u.state,
      version: u.running?.version ?? null,
      port: u.running?.port ?? null,
      external: u.running !== null && u.child === null,
      enabled: this.#enabled(id),
      error: u.error,
      output: u.state === 'failed' ? u.output.lines() : [],
    };
  }

  /** 활성화하면 지금 켜고 틀을 켤 때도 켠다. 비활성화하면 끄고, 다시 활성화할 때까지 켜지 않는다. */
  async setEnabled(id: PlatformId, on: boolean): Promise<PlatformView> {
    const u = this.#unit(id);
    if (u.state === 'missing') {
      throw new NotFoundError(`${u.label} 플랫폼이 설치되어 있지 않습니다.`);
    }
    const same = on === this.#enabled(id) && on === (u.state === 'running');
    this.#deps.settings.setEnabled(id, on);
    const view = await (on ? this.start(id) : this.stop(id));
    // 켜지 못한 까닭은 #fail 이 남긴다
    if (!same && view.state === (on ? 'running' : 'stopped')) {
      this.#deps.notices.add(id, on ? 'ok' : 'info', on ? '활성화됨' : '비활성화됨');
    }
    return view;
  }

  start(id: PlatformId): Promise<PlatformView> {
    const u = this.#unit(id);
    if (u.state === 'missing') {
      throw new NotFoundError(`${u.label} 플랫폼이 설치되어 있지 않습니다.`);
    }
    u.retry?.abort();
    return this.#inTurn(u, async () => {
      if (u.state !== 'running') {
        u.crashes = 0;
        await this.#launch(u);
      }
    });
  }

  stop(id: PlatformId): Promise<PlatformView> {
    const u = this.#unit(id);
    u.retry?.abort();
    return this.#inTurn(u, () => this.#halt(u));
  }

  /**
   * 꺼 놓고 실행 파일을 바꾼 뒤, 켜져 있었으면 다시 켠다. 바꾸지 못했거나 바꾼 것이 켜지지 않으면 앞의 것을 다시 켜고 까닭을 던진다.
   * 켜기, 끄기와 겹치지 않게 같은 줄에 선다.
   */
  replace(id: PlatformId, r: Replacement): Promise<PlatformView> {
    const u = this.#unit(id);
    u.retry?.abort();
    return this.#inTurn(u, async () => {
      if (this.view(id).external) {
        throw new ConflictError('외부에서 실행한 플랫폼이 있습니다. 먼저 종료하세요.');
      }
      const wasRunning = u.state === 'running';
      await this.#halt(u);
      const again = async (): Promise<void> => {
        this.#set(u, this.#deps.find(id) === null ? 'missing' : 'stopped');
        if (u.state === 'stopped' && (wasRunning || r.start)) {
          u.crashes = 0;
          await this.#launch(u);
        }
      };
      try {
        await r.apply();
      } catch (e) {
        await again();
        throw e;
      }
      if (r.start) {
        this.#deps.settings.setEnabled(id, true); // 비활성화한 채 제거했던 것도 새로 설치하면 쓴다
      }
      await again();
      const { state, error, output } = this.view(id);
      if (state === 'failed' && r.undo !== null) {
        const why = [`새 버전이 실행되지 않아 이전 버전으로 되돌렸습니다. ${error}`, output.at(-1)].filter(Boolean).join(' ');
        await r.undo();
        await again();
        throw new Error(why);
      }
    });
  }

  /** 지금 떠 있는 것과 맞춘다. 켜거나 끄는 중인 것은 건드리지 않는다. */
  async refresh(): Promise<void> {
    await Promise.all(
      [...this.#units.values()].map(async (u) => {
        if (u.state === 'starting' || u.state === 'stopping') {
          return;
        }
        const before = u.state;
        const found = await findPlatform(u.id, this.#deps.peers);
        // 확인하는 사이 켜기나 끄기가 시작되었거나, 바빠서 늦게 답한 것이면 그대로 둔다
        if (u.state !== before || (found === null && u.child !== null)) {
          return;
        }
        if (found !== null) {
          if (u.running?.pid !== found.pid || u.running.port !== found.port || u.state !== 'running') {
            u.running = found;
            u.runningSince = Date.now();
            this.#set(u, 'running');
          }
        } else if (u.state === 'running') {
          this.#set(u, 'stopped');
        } else {
          const installed = this.#deps.find(u.id) !== null;
          if (installed === (u.state === 'missing')) {
            this.#set(u, installed ? 'stopped' : 'missing');
          }
        }
      }),
    );
  }

  /** 틀을 끈다. 틀이 띄운 것은 함께 끄고, 따로 띄운 것은 둔다. */
  async close(): Promise<void> {
    this.#closing.abort();
    await this.#watching;
    await Promise.all(
      [...this.#units.values()].map((u) => {
        u.retry?.abort();
        return this.#inTurn(u, async () => {
          if (u.child !== null) {
            await this.#halt(u);
          }
        });
      }),
    );
  }

  async #watch(): Promise<void> {
    const { signal } = this.#closing;
    while (!signal.aborted) {
      await sleep(this.#timing.watchMs, signal);
      if (!signal.aborted) {
        await this.refresh();
      }
    }
  }

  async #launch(u: Unit): Promise<void> {
    if (this.#closing.signal.aborted) {
      return;
    }
    // 그 사이 사람이 따로 띄웠으면 하나 더 띄우지 않는다
    const already = await findPlatform(u.id, this.#deps.peers);
    if (already !== null) {
      this.#ran(u, already);
      return;
    }
    const program = this.#deps.find(u.id);
    if (program === null) {
      this.#set(u, 'missing');
      return;
    }
    u.output.clear();
    this.#set(u, 'starting');
    let child: Child;
    try {
      child = Bun.spawn([...program.command], {
        cwd: program.cwd,
        // 사람이 직접 띄운 것과 같은 환경을 준다. 비밀 값은 플랫폼이 자기 자식에게 넘길 때 거른다(core `cleanEnv`)
        env: { ...this.#deps.env, [ENV_SHELL_RUN_MODE]: 'shell' },
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      });
    } catch (e) {
      this.#fail(u, `실행하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    u.child = child;
    u.output.follow(child.stdout as ReadableStream<Uint8Array>);
    u.output.follow(child.stderr as ReadableStream<Uint8Array>);
    void child.exited.then((code) => this.#exited(u, child, code));
    const until = Date.now() + this.#timing.startLimitMs;
    while (child.exitCode === null && child.signalCode === null && Date.now() < until) {
      const found = await findPlatform(u.id, this.#deps.peers);
      if (found !== null) {
        this.#ran(u, found);
        return;
      }
      await sleep(this.#timing.pollMs);
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      await u.output.settled();
      this.#fail(u, `실행하지 못하고 종료되었습니다(종료 코드 ${child.exitCode ?? child.signalCode}).`);
    } else {
      u.child = null;
      await killTree(child.pid);
      this.#fail(u, `${Math.round(this.#timing.startLimitMs / 1000)}초 안에 시작되지 않아 중지했습니다.`);
    }
  }

  #ran(u: Unit, running: RunningPlatform): void {
    u.running = running;
    u.runningSince = Date.now();
    this.#set(u, 'running');
    log.info(`${u.name} 켜짐: 포트 ${running.port}, pid ${running.pid}`);
  }

  /** 자식이 끝났다. 켜는 중과 끄는 중은 그 일을 하는 쪽이 상태를 정한다. */
  #exited(u: Unit, child: Child, code: number): void {
    if (u.child !== child) {
      return;
    }
    u.child = null;
    if (u.state !== 'running') {
      return;
    }
    if (code === 0) {
      this.#set(u, 'stopped');
      this.#note(u, 'info', '종료됨');
      return;
    }
    if (code === EXIT_RESTART) {
      this.#relaunch(u, 0);
      return;
    }
    u.crashes = Date.now() - u.runningSince >= this.#timing.settledMs ? 1 : u.crashes + 1;
    const wait = this.#timing.backoffMs[u.crashes - 1];
    log.warn(`${u.label} 플랫폼이 예기치 않게 종료되었습니다(종료 코드 ${code}, ${u.crashes}번째)`);
    if (wait === undefined) {
      this.#fail(u, `반복해서 종료되어 중지했습니다(종료 코드 ${code}).`);
    } else {
      this.#note(u, 'warn', '비정상 종료, 다시 시작하는 중');
      this.#relaunch(u, wait);
    }
  }

  #relaunch(u: Unit, waitMs: number): void {
    const retry = new AbortController();
    u.retry = retry;
    this.#set(u, 'starting');
    void this.#inTurn(u, async () => {
      await sleep(waitMs, retry.signal);
      if (retry.signal.aborted) {
        // 사람이 켜기나 끄기를 눌렀다. 뒤에 선 그 일이 이어서 한다
        this.#set(u, 'stopped');
        return;
      }
      await this.#launch(u);
    });
  }

  async #halt(u: Unit): Promise<void> {
    const { running, child } = u;
    if (running === null) {
      if (u.state === 'failed') {
        this.#set(u, 'stopped');
      }
      return;
    }
    this.#set(u, 'stopping');
    await this.#askToStop(running.port).catch((e: unknown) => log.warn(`${u.name}에 끄기를 보내지 못했습니다: ${String(e)}`));
    const until = Date.now() + this.#timing.stopLimitMs;
    let gone = false;
    while (!gone && Date.now() < until) {
      await sleep(this.#timing.pollMs);
      gone = child === null ? (await findPlatform(u.id, this.#deps.peers)) === null : child.exitCode !== null || child.signalCode !== null;
    }
    if (!gone && child !== null) {
      await killTree(child.pid);
      gone = true;
    }
    if (gone) {
      this.#set(u, 'stopped');
    } else {
      // 따로 띄운 것은 강제로 끄지 않는다
      this.#set(u, 'running');
      u.error = '외부에서 실행한 플랫폼이 종료되지 않습니다. 실행한 터미널에서 종료하세요.';
    }
  }

  async #askToStop(port: number): Promise<void> {
    await withDeadline(5_000, async (signal) => {
      const headers = { Origin: `http://127.0.0.1:${port}` };
      const res = await forward({ port, method: 'POST', path: '/api/system/shutdown', headers, body: new Uint8Array(), signal });
      await res.body.cancel();
    });
  }

  #fail(u: Unit, message: string): void {
    log.error(`${u.name}: ${message}`);
    this.#set(u, 'failed');
    u.error = message;
    this.#note(u, 'error', `실행 실패: ${message}`);
  }

  /** 저절로 일어난 일을 알림에 남긴다. 틀을 끄면서 함께 꺼지는 것은 남기지 않는다. */
  #note(u: Unit, level: 'info' | 'warn' | 'error', what: string): void {
    if (!this.#closing.signal.aborted) {
      this.#deps.notices.add(u.id, level, what);
    }
  }

  #set(u: Unit, state: RunState): void {
    u.state = state;
    u.error = null;
    if (state !== 'running' && state !== 'stopping') {
      u.running = null;
    }
  }

  async #inTurn(u: Unit, work: () => Promise<void>): Promise<PlatformView> {
    const turn = u.queue.then(work);
    u.queue = turn.catch((e: unknown) => log.error(`${u.name} 처리 실패: ${String(e)}`));
    await turn;
    return this.view(u.id);
  }

  #enabled(id: PlatformId): boolean {
    return !this.#deps.settings.get().manual.includes(id);
  }

  #unit(id: PlatformId): Unit {
    return this.#units.get(id)!;
  }
}
