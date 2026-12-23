import { createHash } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { CHECK_FLAG } from '@forgestead/agent-core/boot/self-check.ts';
import { ConflictError, NotFoundError } from '@forgestead/agent-core/http/respond.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { sleep } from '@forgestead/agent-core/platform/sleep.ts';

import type { InstallJob, UpdatesView } from '../api/updates.ts';
import { ENV_KEYS } from '../config.ts';
import type { Notices } from '../notices.ts';
import { InstallFiles } from './install-files.ts';
import { LIST_LIMIT_MS, newer, type ProductId, type Release, type Releases, REPO } from './releases.ts';
import type { Supervisor } from './supervisor.ts';

const EVERY_MS = 6 * 60 * 60 * 1000;
/** 받는 중에 이만큼 아무것도 오지 않으면 끊는다 */
const STALL_MS = 60_000;
const CHECK_LIMIT_MS = 120_000;

export interface InstallerDeps {
  /** 플랫폼을 설치하는 폴더 */
  readonly dir: string;
  readonly supervisor: Supervisor;
  readonly notices: Notices;
  /** 틀의 판 */
  readonly version: string;
  /** null 이면 소스에서 띄운 틀이다. 설치하지 않는다 */
  readonly releases: Releases | null;
}

interface Slot {
  readonly files: InstallFiles;
  installed: string | null;
  job: InstallJob | null;
  error: string | null;
}

/**
 * 플랫폼을 설치하고 올리고 지운다. 받은 파일은 해시를 맞춰 보고, 임시 홈에서 스스로 확인(`--check`)하게 한 뒤에야 제자리에 놓는다.
 * 그때까지 쓰던 판은 그대로 돈다. 새 판이 켜지지 않으면 앞의 판과 DB 로 되돌린다.
 */
export class Installer {
  readonly #deps: InstallerDeps;
  readonly #slots: ReadonlyMap<PlatformId, Slot>;
  readonly #closing = new AbortController();
  readonly #work = new Set<Promise<void>>();
  #latest: ReadonlyMap<ProductId, Release> = new Map();
  #checkedAt: number | null = null;
  #problem: string | null = null;

  constructor(deps: InstallerDeps) {
    this.#deps = deps;
    this.#slots = new Map(
      PLATFORMS.map(({ id }) => [id, { files: new InstallFiles(deps.dir, id), installed: null, job: null, error: null }]),
    );
  }

  /** 설치된 판을 읽고, 새 판이 있는지 때때로 확인한다. */
  async open(): Promise<void> {
    await Promise.all([...this.#slots.values()].map(async (s) => (s.installed = await s.files.version())));
    if (this.#deps.releases !== null) {
      this.#track(this.#watch());
    }
  }

  view(): UpdatesView {
    const { version } = this.#deps;
    const shell = this.#latest.get('platform')?.version;
    return {
      managed: this.#deps.releases !== null,
      shell: {
        version,
        newer:
          shell !== undefined && newer(shell, version)
            ? { version: shell, url: `https://github.com/${REPO}/releases/tag/platform-v${shell}` }
            : null,
      },
      checkedAt: this.#checkedAt,
      problem: this.#problem,
      platforms: [...this.#slots].map(([id, s]) => {
        const latest = this.#latest.get(id);
        return {
          id,
          installed: s.installed,
          latest: latest === undefined ? null : { version: latest.version, bytes: latest.bytes },
          outdated: latest !== undefined && s.installed !== null && (s.installed === '' || newer(latest.version, s.installed)),
          job: s.job,
          error: s.error,
        };
      }),
    };
  }

  /** 새 판이 있는지 지금 확인한다. 실패는 던지지 않고 화면에 알린다. */
  async check(): Promise<void> {
    const { releases } = this.#deps;
    if (releases === null) {
      return;
    }
    try {
      this.#latest = await withDeadline(LIST_LIMIT_MS, (signal) => releases.latest(AbortSignal.any([signal, this.#closing.signal])));
      this.#checkedAt = Date.now();
      this.#problem = null;
    } catch (e) {
      this.#problem = `새 버전을 확인하지 못했습니다. ${messageOf(e)}`;
      log.warn(this.#problem);
    }
  }

  /** 가장 새 판을 설치하거나 그 판으로 올린다. 바로 돌아오고, 진행은 {@link view} 로 본다. */
  install(id: PlatformId): void {
    const { slot, releases } = this.#free(id);
    const release = this.#latest.get(id);
    if (release === undefined) {
      throw new NotFoundError('이 PC에서 실행할 수 있는 릴리스를 찾지 못했습니다. 업데이트를 다시 확인해 보세요.');
    }
    if (this.#deps.supervisor.view(id).external) {
      throw new ConflictError('외부에서 실행한 플랫폼이 있습니다. 먼저 종료하세요.');
    }
    const what = slot.installed === null ? '설치' : '업데이트';
    slot.error = null;
    slot.job = { phase: 'downloading', percent: 0 };
    this.#track(
      this.#install(id, slot, releases, release)
        .then(() => this.#deps.notices.add(id, 'ok', `${what} 완료(${release.version})`))
        .catch((e: unknown) => {
          slot.error = messageOf(e);
          log.error(`${id} ${release.version} 설치 실패: ${slot.error}`);
          if (!this.#closing.signal.aborted) {
            this.#deps.notices.add(id, 'error', `${what} 실패: ${slot.error}`);
          }
        })
        .finally(async () => {
          await slot.files.discard();
          slot.installed = await slot.files.version();
          slot.job = null;
        }),
    );
  }

  /** 끄고 실행 파일을 지운다. 기록과 설정은 남긴다. */
  async remove(id: PlatformId): Promise<void> {
    const { slot } = this.#free(id);
    if (slot.installed === null) {
      throw new NotFoundError('Forgestead가 설치한 플랫폼이 아닙니다.');
    }
    slot.error = null;
    await this.#deps.supervisor.replace(id, { apply: () => slot.files.remove(), undo: null, start: false });
    slot.installed = null;
    this.#deps.notices.add(id, 'info', '제거됨');
  }

  async close(): Promise<void> {
    this.#closing.abort();
    await Promise.all(this.#work);
  }

  async #install(id: PlatformId, slot: Slot, releases: Releases, release: Release): Promise<void> {
    const { files } = slot;
    const first = slot.installed === null;
    await files.prepare();
    await this.#download(slot, releases, release);
    slot.job = { phase: 'checking', percent: 100 };
    await this.#selfCheck(files);
    this.#closing.signal.throwIfAborted();
    slot.job = { phase: 'replacing', percent: 100 };
    await this.#deps.supervisor.replace(id, {
      apply: () => files.apply(release.version),
      undo: first ? null : () => files.undo(),
      start: first,
    });
    await files.forget();
    log.info(`${id} ${release.version} 설치함`);
  }

  async #download(slot: Slot, releases: Releases, release: Release): Promise<void> {
    const stalled = new AbortController();
    const signal = AbortSignal.any([stalled.signal, this.#closing.signal]);
    const hash = createHash('sha256');
    const stop = (): void => stalled.abort(new Error('다운로드가 멈췄습니다. 네트워크를 확인하고 다시 시도하세요.'));
    let timer = setTimeout(stop, STALL_MS);
    const file = await open(slot.files.incoming, 'wx', 0o700);
    let size = 0;
    try {
      for await (const chunk of await releases.download(release, signal)) {
        clearTimeout(timer);
        timer = setTimeout(stop, STALL_MS);
        size += chunk.length;
        if (size > release.bytes) {
          throw new Error('받은 파일이 릴리스에 적힌 것보다 큽니다.');
        }
        hash.update(chunk);
        await file.writeFile(chunk);
        slot.job = { phase: 'downloading', percent: Math.floor((size / release.bytes) * 100) };
      }
    } finally {
      clearTimeout(timer);
      await file.close();
    }
    if (size !== release.bytes || hash.digest('hex') !== release.sha256) {
      throw new Error('받은 파일이 릴리스에 적힌 것과 다릅니다. 다시 시도하세요.');
    }
  }

  /** 이 PC 에서 뜨는지 스스로 보게 한다. 임시 폴더를 홈으로 써서 쓰던 기록을 건드리지 않는다. */
  async #selfCheck(files: InstallFiles): Promise<void> {
    const cwd = await mkdtemp(join(tmpdir(), 'platform-check-'));
    try {
      const child = Bun.spawn([files.incoming, CHECK_FLAG], {
        cwd,
        env: { ...cleanEnv(), [ENV_KEYS.token]: undefined },
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'pipe',
      });
      const kill = (): void => child.kill('SIGKILL');
      const timer = setTimeout(kill, CHECK_LIMIT_MS);
      this.#closing.signal.addEventListener('abort', kill, { once: true });
      const said = await new Response(child.stderr).text();
      const code = await child.exited;
      clearTimeout(timer);
      this.#closing.signal.removeEventListener('abort', kill);
      if (code !== 0) {
        throw new Error(`받은 버전이 이 PC에서 실행되지 않습니다(종료 코드 ${code}). ${said.trim().split('\n').at(-1) ?? ''}`.trim());
      }
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }

  #free(id: PlatformId): { readonly slot: Slot; readonly releases: Releases } {
    const slot = this.#slots.get(id)!;
    const { releases } = this.#deps;
    if (releases === null) {
      throw new ConflictError('소스 코드로 실행 중일 때는 설치할 수 없습니다.');
    }
    if (slot.job !== null) {
      throw new ConflictError('이미 설치하는 중입니다.');
    }
    return { slot, releases };
  }

  async #watch(): Promise<void> {
    const { signal } = this.#closing;
    while (!signal.aborted) {
      await this.check();
      await sleep(EVERY_MS, signal);
    }
  }

  #track(work: Promise<void>): void {
    const done = work.finally(() => this.#work.delete(done));
    this.#work.add(done);
  }
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
