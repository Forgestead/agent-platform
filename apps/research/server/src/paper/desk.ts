import { mkdirSync, rmSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import type { HarnessContext } from '../harness/agent-run.ts';
import type { GitOps } from '../harness/git.ts';

/** 투고본에 드는 파일: 원고를 두는 자리의 파일에서 에이전트 지침과 메모를 뺀 것. */
export async function submittedFiles(git: GitOps, root: string, sha: string, places: readonly string[]): Promise<string[]> {
  return places.length === 0
    ? []
    : (await git.listFiles(root, sha, places)).filter((p) => !/(^|\/)(CLAUDE|AGENTS|README)\.md$|(^|\/)\./i.test(p));
}

/** 그 커밋의 투고본만 꺼낸 폴더에서 일한다. 연구 폴더, 기준 문서, 지난 기록은 닿지 않는다. 끝나면 치운다. */
export async function atDesk<T>(
  c: Pick<HarnessContext, 'git' | 'home'>,
  at: {
    readonly projectId: number;
    readonly root: string;
    readonly name: string;
    readonly sha: string;
    readonly places: readonly string[];
  },
  work: (desk: string, files: readonly string[]) => Promise<T>,
): Promise<T> {
  const base = join(c.home, 'worktrees', `p${at.projectId}`);
  const tree = join(base, `${at.name}-tree`);
  const desk = join(base, at.name);
  try {
    await c.git.removeWorktree(at.root, tree);
    await c.git.addDetached(at.root, tree, at.sha);
    rmSync(desk, { recursive: true, force: true });
    mkdirSync(desk, { recursive: true });
    const files = await submittedFiles(c.git, at.root, at.sha, at.places);
    for (const path of files) {
      mkdirSync(dirname(join(desk, path)), { recursive: true });
      await cp(join(tree, path), join(desk, path), { verbatimSymlinks: true });
    }
    return await work(desk, files);
  } finally {
    await c.git.removeWorktree(at.root, tree).catch((e: unknown) => log.warn(`심사 폴더를 치우지 못했습니다: ${(e as Error).message}`));
    rmSync(desk, { recursive: true, force: true });
  }
}
