import { constants, copyFileSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import type { HarnessTaskRow } from '../db/schema.ts';
import type { HarnessContext } from './agent-run.ts';
import { resultPaths } from './blind.ts';
import { PATHS } from './governance.ts';

/**
 * git 이 무시하는 원시 결과. 작업 트리에만 있어서 병합한 뒤 치우면 사라진다. 치우기 전에 앱 홈으로 옮겨 두고, 같은 주장을 다루는
 * 뒤 작업의 작업 트리에는 사본을 같은 자리에 놓는다. 커밋에는 들어가지 않는다(git 이 무시하는 것만 옮기고 놓는다).
 */

/** 한 작업에 가져다 놓는 사본의 상한. */
const BRING_MAX = 2 * 1024 * 1024 * 1024;

export const keptRoot = (home: string, projectId: number) => join(home, 'results', `p${projectId}`);

/** 치울 작업 트리의 원시 결과를 옮겨 둔다. 옮긴 것이 있으면 그 폴더. 던지면 작업 트리를 치우지 않는다. */
export async function keepResults(c: HarnessContext, task: HarnessTaskRow): Promise<string | null> {
  const tree = task.worktree ?? '';
  if (!existsSync(tree)) {
    return task.kept;
  }
  const dirs = [...new Set([...c.store.taskRuns(task.id).map((r) => r.runDir), ...resultPaths(await c.git.show(tree, 'HEAD', PATHS))])];
  const others = c.store.tasks(task.projectId, 10_000).flatMap((t) => (t.kept === null || t.id === task.id ? [] : [t.kept]));
  // 앞 작업에서 가져다 놓은 사본은 다시 옮기지 않는다
  const files = (dirs.length === 0 ? [] : await c.git.ignoredFiles(tree, dirs)).filter(
    (f) => !others.some((dir) => existsSync(join(dir, f))),
  );
  if (files.length === 0) {
    return task.kept;
  }
  const dest = join(keptRoot(c.home, task.projectId), `t${task.id}`);
  for (const file of files) {
    const to = join(dest, file);
    mkdirSync(dirname(to), { recursive: true });
    move(join(tree, file), to);
  }
  return dest;
}

function move(from: string, to: string): void {
  try {
    renameSync(from, to);
  } catch {
    // 다른 디스크면 이름만 바꿀 수 없다. 작업 트리는 곧 치운다
    copyFileSync(from, to);
  }
}

/** 같은 주장을 다룬 앞 작업의 원시 결과를 작업 트리에 놓는다. 못 놓아도 작업은 이어 간다. */
export async function bringResults(
  c: HarnessContext,
  task: Pick<HarnessTaskRow, 'id' | 'projectId' | 'claims'>,
  tree: string,
): Promise<void> {
  let room = BRING_MAX;
  for (const old of c.store.tasks(task.projectId, 10_000)) {
    if (old.kept === null || old.id === task.id || !existsSync(old.kept) || !old.claims.some((x) => task.claims.includes(x))) {
      continue;
    }
    try {
      const from = old.kept;
      const files = [...new Bun.Glob('**/*').scanSync({ cwd: from, onlyFiles: true, dot: true })].filter((f) => !existsSync(join(tree, f)));
      const size = files.reduce((n, f) => n + statSync(join(from, f)).size, 0);
      if (size > room) {
        log.warn(`작업 #${old.id} 의 원시 결과가 커서 작업 #${task.id} 에 놓지 않습니다.`);
        continue;
      }
      room -= size;
      // 여기서 무시하지 않는 자리면 커밋에 섞이므로 놓지 않는다
      const ignored = new Set(await c.git.wouldIgnore(tree, files));
      for (const file of files.filter((f) => ignored.has(f))) {
        const to = join(tree, file);
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(join(from, file), to, constants.COPYFILE_FICLONE);
      }
    } catch (e) {
      log.warn(`작업 #${old.id} 의 원시 결과를 가져오지 못했습니다: ${(e as Error).message}`);
    }
  }
}
