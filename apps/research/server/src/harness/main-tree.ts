import { constants, copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import { relativeInside } from '../project/paths.ts';
import type { HarnessContext } from './agent-run.ts';
import { resultPaths } from './blind.ts';
import { PATHS } from './governance.ts';

/** 가져다 놓는 원시 결과의 상한. */
const BRING_MAX = 2 * 1024 * 1024 * 1024;

type TreeContext = Pick<HarnessContext, 'git' | 'home' | 'paperFiles'>;

/**
 * 연구 저장소 main 의 파일을 꺼낸 폴더에서 읽힌다. 연구 폴더는 사람이 받아 오지 않으면 옛 판에 머물러 있어, 거기서 읽히면 지금 원고의
 * 문장을 옛 문서와 견주게 된다. 커밋하지 않는 것(논문 PDF, git 이 무시하는 원시 결과)은 연구 폴더에서 사본을 놓는다.
 * main 이 없는 폴더면 연구 폴더에서 읽힌다. 끝나면 치운다.
 *
 * @param at.name 폴더 이름. 같은 이름을 함께 쓰는 일은 한 번에 하나만 돌아야 한다.
 * @param at.sha 꺼낼 커밋. 없으면 지금 받아 둔 main.
 */
export async function atMain<T>(
  c: TreeContext,
  at: { readonly projectId: number; readonly root: string; readonly name: string; readonly sha?: string },
  work: (tree: string) => Promise<T>,
): Promise<T> {
  const sha = at.sha ?? (await c.git.resolve(at.root, 'origin/main'));
  if (sha === null || sha === '') {
    return work(at.root);
  }
  const tree = join(c.home, 'worktrees', `p${at.projectId}`, at.name);
  const clear = async () => {
    await c.git.removeWorktree(at.root, tree);
    rmSync(tree, { recursive: true, force: true });
  };
  try {
    await clear();
    mkdirSync(dirname(tree), { recursive: true });
    await c.git.addDetached(at.root, tree, sha);
    await bring(c, at, tree);
    return await work(tree);
  } finally {
    await clear().catch((e: unknown) => log.warn(`점검 폴더를 치우지 못했습니다: ${(e as Error).message}`));
  }
}

/** 커밋하지 않는 파일의 사본을 같은 자리에 놓는다. 못 놓아도 점검은 이어 간다. */
async function bring(c: TreeContext, at: { readonly projectId: number; readonly root: string }, tree: string): Promise<void> {
  try {
    const results = resultPaths(await c.git.show(tree, 'HEAD', PATHS));
    const raw = results.length === 0 ? [] : await c.git.ignoredFiles(at.root, results);
    let room = BRING_MAX;
    // 논문을 먼저 놓는다(인용을 확인하려면 꼭 있어야 한다)
    for (const file of new Set([...c.paperFiles(at.projectId), ...raw])) {
      const rel = relativeInside(at.root, file);
      const to = join(tree, file);
      if (rel === null || relativeInside(tree, to) === null || existsSync(to) || !existsSync(join(at.root, file))) {
        continue;
      }
      const { size } = statSync(join(at.root, file));
      if (size > room) {
        log.warn(`${file} 이 커서 점검 폴더에 놓지 않습니다.`);
        continue;
      }
      room -= size;
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(at.root, file), to, constants.COPYFILE_FICLONE);
    }
  } catch (e) {
    log.warn(`점검 폴더에 커밋하지 않은 파일을 놓지 못했습니다: ${(e as Error).message}`);
  }
}
