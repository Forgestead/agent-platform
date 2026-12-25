import { mkdirSync, rmSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import type { HarnessContext } from '../harness/agent-run.ts';
import type { GitOps } from '../harness/git.ts';
import { isPaperText, withoutNotes } from './manuscript.ts';

const FIGURE = /\.(png|jpe?g|gif|svg|webp|pdf|eps)$/i;

/** 원고가 가리키는 그림의 자리(저장소 맨 위에서). LaTeX 는 확장자를 안 적기도 해 이름만 있으면 붙여 본다. */
export function figuresOf(file: { readonly path: string; readonly text: string }): string[] {
  const tex = /\.tex$/i.test(file.path);
  const text = tex ? file.text.replace(/(^|[^\\])%.*$/gm, '$1') : withoutNotes(file).text.replace(/<!--[\s\S]*?-->/g, '');
  const said = tex
    ? [...text.matchAll(/\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)].map((m) => m[1] ?? '')
    : [
        ...[...text.matchAll(/!\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))/g)].map((m) => m[1] ?? m[2] ?? ''),
        ...[...text.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1] ?? ''),
      ];
  const paths = said.flatMap((raw) => {
    const plain = raw.trim().replace(/[?#].*$/, '');
    if (plain === '' || /^([a-z][a-z\d+.-]*:|\/)/i.test(plain)) {
      return [];
    }
    const at = posix.normalize(posix.join(posix.dirname(file.path), decoded(plain)));
    // 저장소 밖과 숨긴 폴더는 넣지 않는다
    if (/(^|\/)\./.test(at)) {
      return [];
    }
    return FIGURE.test(at) ? [at] : tex ? ['pdf', 'png', 'jpg', 'eps'].map((x) => `${at}.${x}`) : [];
  });
  return [...new Set(paths)];
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** 투고본에 드는 파일: 원고를 두는 자리의 파일에서 에이전트 지침과 메모를 뺀 것, 그리고 원고가 가리키는 그림(다른 폴더에 있어도). */
export async function submittedFiles(git: GitOps, root: string, sha: string, places: readonly string[]): Promise<string[]> {
  if (places.length === 0) {
    return [];
  }
  const own = (await git.listFiles(root, sha, places)).filter((p) => !/(^|\/)(CLAUDE|AGENTS|README)\.md$|(^|\/)\./i.test(p));
  const texts = await Promise.all(own.filter(isPaperText).map(async (path) => ({ path, text: (await git.show(root, sha, path)) ?? '' })));
  const figures = [...new Set(texts.flatMap(figuresOf))].filter((p) => !own.includes(p));
  // 커밋된 파일만 남는다
  return figures.length === 0 ? own : [...own, ...(await git.listFiles(root, sha, figures)).filter((p) => figures.includes(p))];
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
