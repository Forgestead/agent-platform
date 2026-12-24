import type { MachineState, RunKind, RunWait } from '../api/harness.ts';
import type { MeasureGate } from '../machine/measure-gate.ts';
import { noisyReasons, type Probe } from '../machine/probe.ts';

/** 시작을 기다리는 실행에 사람이 보내는 신호. */
export class ReadySignal {
  #state: 'wait' | 'force' | 'cancel' = 'wait';
  readonly #waiters = new Set<() => void>();

  get cancelled(): boolean {
    return this.#state === 'cancel';
  }
  get forced(): boolean {
    return this.#state === 'force';
  }

  force(): void {
    this.#set('force');
  }
  cancel(): void {
    this.#set('cancel');
  }

  /** 신호가 오거나 `ms` 가 지날 때까지. */
  async sleep(ms: number): Promise<void> {
    const timer = Promise.withResolvers<void>();
    const id = setTimeout(timer.resolve, ms);
    await Promise.race([timer.promise, this.changed()]);
    clearTimeout(id);
  }

  changed(): Promise<void> {
    return new Promise((resolve) => this.#waiters.add(resolve));
  }

  #set(state: 'force' | 'cancel'): void {
    this.#state = state;
    for (const resolve of this.#waiters) {
      resolve();
    }
    this.#waiters.clear();
  }
}

export interface ReadyInput {
  readonly kind: RunKind;
  /** 돌릴 서버(이 PC 면 null). */
  readonly host: string | null;
  readonly gate: MeasureGate;
  readonly probe: Probe;
  /** 바쁘거나 연결되지 않을 때 다시 보는 간격. */
  readonly retryMs: number;
  /** 측정 실험을 시작하는 시간대가 아니면 기다리는 글. */
  readonly closed: () => string | null;
  readonly signal: ReadySignal;
  /** 지난번에 걸린 시간(안내 글에 쓴다). */
  readonly lastMs: number | null;
  readonly onWait: (wait: RunWait) => void;
}

export interface Ready {
  readonly machine: MachineState | null;
  /** 에이전트를 비켜서게 했으면 끝난 뒤 부른다. */
  readonly release: () => void;
}

/**
 * 실험을 시작해도 될 때까지 기다린다. 취소하면 null.
 * - 서버에 연결되지 않으면 기다린다. 이 PC 로 바꾸지 않는다(다른 PC 에서 잰 값과 비교할 수 없다).
 * - 측정 실험은 PC 가 조용해야 시작한다. 이 PC 에서 재면 에이전트도 비켜서게 한다. 바빠서 못 하는 동안에는 에이전트를 놓아준다.
 */
export async function untilReady(input: ReadyInput): Promise<Ready | null> {
  const { gate, signal, host } = input;
  const alone = input.kind === 'measure' && host === null;
  for (;;) {
    const closed = input.kind === 'measure' && !signal.forced ? input.closed() : null;
    if (closed !== null && !signal.cancelled) {
      input.onWait({ kind: 'hours', text: closed });
      await signal.sleep(input.retryMs);
      continue;
    }
    if (alone) {
      gate.hold();
      while (gate.busy && !signal.cancelled && !signal.forced) {
        input.onWait({ kind: 'agents', text: '다른 에이전트의 작업이 끝나기를 기다립니다.' });
        await Promise.race([gate.changed(), signal.changed()]);
      }
    }
    const release = alone ? () => gate.release() : () => {};
    const machine = signal.cancelled ? null : await input.probe(host);
    if (signal.cancelled) {
      release();
      return null;
    }
    const wait = waitOf(input, machine);
    if (wait === null) {
      return { machine, release };
    }
    release();
    input.onWait(wait);
    await signal.sleep(input.retryMs);
  }
}

function waitOf({ kind, host, signal, lastMs }: ReadyInput, machine: MachineState | null): RunWait | null {
  if (machine === null) {
    return host === null
      ? null
      : { kind: 'offline', text: `서버 ${host}에 연결되지 않습니다. 연결되면 시작합니다. 이 PC로 바꿔 실행하지 않습니다.` };
  }
  if (kind === 'compute' || signal.forced) {
    return null;
  }
  const reasons = noisyReasons(machine);
  if (reasons.length === 0) {
    return null;
  }
  const time = lastMs === null ? '' : ` 지난번 측정은 ${Math.max(1, Math.round(lastMs / 60_000))}분 걸렸습니다.`;
  return { kind: 'machine', text: `${reasons.join(' ')}${time}` };
}
