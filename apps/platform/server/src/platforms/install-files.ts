import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { writeFileAtomic } from '@forgestead/agent-core/platform/peer-file.ts';

import { installedExe, platformHome } from './programs.ts';

/** 설치한 플랫폼 하나의 파일. 실행 파일과 그 플랫폼의 기록(DB, `.env`)이 한 폴더에 있어, 바꾸는 것은 여기 적힌 것만이다. */
export class InstallFiles {
  readonly exe: string;
  /** 받는 중인 파일 */
  readonly incoming: string;
  readonly #note: string;
  readonly #backup: string;
  /** 업데이트한 판이 켜지면서 DB 를 새 모양으로 바꾼다. 되돌리려면 DB 도 앞의 것이어야 한다 */
  readonly #kept: readonly string[];
  readonly #home: string;

  constructor(home: string, id: PlatformId) {
    this.#home = platformHome(home, id);
    this.exe = installedExe(home, id);
    this.incoming = join(this.#home, '.incoming', this.exe.slice(this.#home.length + 1));
    this.#note = join(this.#home, 'installed.json');
    this.#backup = join(this.#home, '.previous');
    const db = join(this.#home, `${id}-agent.db`);
    this.#kept = [this.exe, this.#note, db, `${db}-wal`, `${db}-shm`];
  }

  /** 설치한 판. 실행 파일이 없으면 null, 판을 모르면 빈 글 */
  async version(): Promise<string | null> {
    if (!existsSync(this.exe)) {
      return null;
    }
    const raw = await readFile(this.#note, 'utf8').then(JSON.parse, () => null);
    const version = (raw as { version?: unknown } | null)?.version;
    return typeof version === 'string' ? version : '';
  }

  async prepare(): Promise<void> {
    await rm(join(this.incoming, '..'), { recursive: true, force: true });
    await mkdir(join(this.incoming, '..'), { recursive: true, mode: 0o700 });
  }

  async discard(): Promise<void> {
    await rm(join(this.incoming, '..'), { recursive: true, force: true });
  }

  /** 받은 것을 제자리에 놓는다. 플랫폼이 꺼져 있을 때만 부른다. */
  async apply(version: string): Promise<void> {
    await this.forget();
    if (existsSync(this.exe)) {
      await mkdir(this.#backup, { mode: 0o700 });
      for (const file of this.#kept.filter((f) => existsSync(f))) {
        await copyFile(file, this.#saved(file));
      }
    }
    await chmod(this.incoming, 0o755);
    await rename(this.incoming, this.exe);
    await writeFileAtomic(this.#note, `${JSON.stringify({ version })}\n`);
  }

  /** 앞의 판으로 되돌린다. */
  async undo(): Promise<void> {
    for (const file of this.#kept) {
      await rm(file, { force: true });
      if (existsSync(this.#saved(file))) {
        await rename(this.#saved(file), file);
      }
    }
    await this.forget();
  }

  /** 앞의 판을 버린다. */
  async forget(): Promise<void> {
    await rm(this.#backup, { recursive: true, force: true });
  }

  /** 실행 파일만 지운다. 기록과 설정은 남아, 다시 설치하면 이어진다. */
  async remove(): Promise<void> {
    await rm(this.exe, { force: true });
    await rm(this.#note, { force: true });
    await this.forget();
  }

  #saved(file: string): string {
    return join(this.#backup, file.slice(this.#home.length + 1));
  }
}
