import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { snapshot } from '@forgestead/agent-core/db/migrate.ts';
import { log } from '@forgestead/agent-core/log.ts';
import type { Database } from 'bun:sqlite';

import type { BackupView } from '../api/study.ts';

/** 하루마다 7개, 그보다 오래된 것은 주마다 4개, 달마다 12개를 남긴다. */
const DAYS = 7;
const WEEKS = 4;
const MONTHS = 12;
const NAME = /^research-agent-(\d{4})-(\d{2})-(\d{2})\.db$/;

const nameOf = (at: Date) =>
  `research-agent-${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}.db`;

/** 남길 백업. `names` 의 날짜만 본다. */
export function keepNames(names: readonly string[]): Set<string> {
  const all = names.filter((n) => NAME.test(n)).sort((a, b) => (a < b ? 1 : -1));
  const keep = new Set(all.slice(0, DAYS));
  const newest = (key: (n: string) => string, max: number) => {
    const seen = new Set<string>();
    for (const n of all) {
      const k = key(n);
      if (!seen.has(k) && seen.size < max) {
        seen.add(k);
        keep.add(n);
      }
    }
  };
  const date = (n: string) => {
    const m = NAME.exec(n);
    return Date.UTC(Number(m?.[1]), Number(m?.[2]) - 1, Number(m?.[3])) / 86_400_000;
  };
  // 1970-01-01 은 목요일이라 월요일에 주가 바뀌게 맞춘다
  newest((n) => String(Math.floor((date(n) + 3) / 7)), WEEKS);
  newest((n) => n.slice(0, 'research-agent-0000-00'.length), MONTHS);
  return keep;
}

/**
 * 기록(DB) 백업. 결정, 작업, 검증 보고서의 원본은 이 PC 의 DB 에만 있다. 하루에 한 번 사본을 뜬다. 다 뜬 뒤에 이름을 바꿔, 끊겨도
 * 반쯤 쓴 파일이 백업으로 남지 않는다.
 */
export class BackupService {
  readonly #sqlite: Database;
  readonly #folder: string;
  readonly #now: () => number;
  #error: string | null = null;

  constructor(sqlite: Database, folder: string, now: () => number = Date.now) {
    this.#sqlite = sqlite;
    this.#folder = folder;
    this.#now = now;
  }

  view(): BackupView {
    const files = existsSync(this.#folder)
      ? readdirSync(this.#folder)
          .filter((n) => NAME.test(n))
          .sort()
          .reverse()
          .map((name) => {
            const stat = statSync(join(this.#folder, name));
            return { name, at: stat.mtimeMs, bytes: stat.size };
          })
      : [];
    return { folder: this.#folder, files, error: this.#error };
  }

  /** 오늘 것이 없으면 뜬다. */
  tick(): void {
    if (!existsSync(join(this.#folder, nameOf(new Date(this.#now()))))) {
      this.run();
    }
  }

  /** 지금 뜬다. 오늘 것이 있으면 바꾼다. 실패하면 까닭을 남기고 앞의 백업은 그대로 둔다. */
  run(): BackupView {
    const file = join(this.#folder, nameOf(new Date(this.#now())));
    const temp = `${file}.part`;
    try {
      mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
      snapshot(this.#sqlite, temp);
      chmodSync(temp, 0o600);
      renameSync(temp, file);
      const names = readdirSync(this.#folder).filter((n) => NAME.test(n));
      const keep = keepNames(names);
      names.filter((n) => !keep.has(n)).forEach((n) => rmSync(join(this.#folder, n)));
      this.#error = null;
    } catch (e) {
      const message = (e as Error).message;
      try {
        rmSync(temp, { force: true });
      } catch {
        // 폴더부터 쓸 수 없는 자리다. 까닭은 위의 것이 말한다
      }
      if (this.#error !== message) {
        log.warn(`기록을 백업하지 못했습니다(${this.#folder}): ${message}`);
      }
      this.#error = message;
    }
    return this.view();
  }
}
