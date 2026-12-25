import { mkdirSync } from 'node:fs';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { type PaceHolds, writePace } from '@forgestead/agent-core/auto/pace.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { repeat } from '@forgestead/agent-core/platform/schedule.ts';
import { newestUsage } from '@forgestead/contract/build.ts';
import { STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { parseStatus } from '@forgestead/contract/parse.ts';
import type { Status } from '@forgestead/contract/status.ts';

import type { PaceRules, PaceView } from '../api/pace.ts';
import type { PlatformView } from '../api/platforms.ts';
import { JsonFile } from '../json-file.ts';
import { type ReadJson, readJson, valid } from '../platforms/manifests.ts';
import type { SettingsStore } from '../settings.ts';
import { busy, dayKey, type DayUsage, holdsOf, noteDay } from './rules.ts';

const EVERY_MS = 10_000;
/** 앞 순서의 작업과 작업 사이에 잠깐 비는 동안 다음 순서가 끼어들지 않게 기다리는 시간 */
export const IDLE_MS = 2 * 60_000;

const isDay = (raw: unknown): raw is DayUsage => {
  const r = raw as Partial<Record<keyof DayUsage, unknown>> | null;
  return typeof r?.day === 'string' && typeof r.used === 'number' && typeof r.last === 'number';
};

export interface PacerDeps {
  readonly home: string;
  /** 플랫폼이 읽는 알림 폴더 */
  readonly runDir: string;
  readonly settings: SettingsStore;
  readonly list: () => readonly PlatformView[];
  readonly read?: ReadJson;
  readonly now?: () => number;
}

/**
 * 사용량 배분: 플랫폼들의 상태(도는 작업, 사용량)와 사람이 정한 규칙으로 플랫폼마다 새 자동 작업을 시작해도 되는지 정해
 * 알림 폴더에 적는다(core `auto/pace.ts`). 플랫폼은 그 파일만 보고 스스로 쉰다. 틀은 플랫폼의 작업을 시키거나 끊지 않는다.
 */
export class Pacer {
  readonly #d: PacerDeps;
  readonly #day: JsonFile<DayUsage>;
  readonly #workedAt = new Map<PlatformId, number>();
  #holds: PaceHolds = {};
  #line: Promise<void> = Promise.resolve();
  #stop: (() => void) | null = null;

  constructor(deps: PacerDeps) {
    this.#d = deps;
    this.#day = new JsonFile(deps.home, 'usage-day.json', isDay);
  }

  /** 플랫폼을 켜기 전에 부른다. 일시정지해 둔 것을 플랫폼이 뜨자마자 볼 수 있게 한다. */
  async open(): Promise<void> {
    mkdirSync(this.#d.runDir, { recursive: true, mode: 0o700 });
    await this.refresh();
    this.#stop ??= repeat('사용량 배분', () => this.refresh(), { initialDelayMs: EVERY_MS, delayMs: EVERY_MS });
  }

  async close(): Promise<void> {
    this.#stop?.();
    this.#stop = null;
    await this.#line;
    await this.#day.flush();
  }

  view(): PaceView {
    const day = this.#day.get();
    return { rules: this.#d.settings.pace(), holds: this.#holds, today: day?.day === dayKey(this.#now()) ? day.used : null };
  }

  async set(rules: PaceRules): Promise<PaceView> {
    this.#d.settings.setPace(rules);
    await this.refresh();
    return this.view();
  }

  /** 다시 재고 적는다. 겹쳐 부르면 차례로 한다(옛 값이 새 값을 덮지 않게). */
  refresh(): Promise<void> {
    this.#line = this.#line.then(() => this.#refresh()).catch((e: unknown) => log.warn(`사용량 배분을 적지 못했습니다: ${String(e)}`));
    return this.#line;
  }

  #now(): number {
    return (this.#d.now ?? Date.now)();
  }

  async #refresh(): Promise<void> {
    const found = await Promise.all(this.#d.list().map(async (p) => ({ id: p.id, status: await this.#status(p) })));
    const now = this.#now();
    for (const { id, status } of found) {
      if (status !== null && busy(status)) {
        this.#workedAt.set(id, now);
      }
    }
    const usage = newestUsage(
      found.map((f) => f.status?.usage),
      now,
    );
    const week = usage?.windows.find((w) => w.id === '7d');
    if (week !== undefined) {
      const before = this.#day.get();
      const next = noteDay(before, week.percent, now);
      if (next.day !== before?.day || next.last !== before.last) {
        this.#day.set(next);
      }
    }
    const { rules, today } = this.view();
    const working = new Set(found.map((f) => f.id).filter((id) => now - (this.#workedAt.get(id) ?? -Infinity) < IDLE_MS));
    this.#holds = holdsOf({ rules, usage, today, working });
    if (!(await writePace(this.#d.runDir, this.#holds))) {
      log.warn('알림 폴더를 쓸 수 없어 사용량 배분을 플랫폼에 알리지 못했습니다.');
    }
  }

  async #status(p: PlatformView): Promise<Status | null> {
    if (p.state !== 'running' || p.port === null) {
      this.#workedAt.delete(p.id);
      return null;
    }
    try {
      return valid(parseStatus(await (this.#d.read ?? readJson)(p.port, STATUS_PATH)));
    } catch {
      // 홈의 상태 읽기가 같은 실패를 로그에 남긴다. 켜져 있지만 답이 없으면 앞에 본 것으로 판단한다
      return null;
    }
  }
}
