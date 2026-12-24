import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { isWindows } from '@forgestead/agent-core/platform/os.ts';
import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import type { ReferenceGitView } from '../src/api/views.ts';
import { excludeReferences, referenceGit, withBlock } from '../src/reference/git-exclude.ts';
import { ReferenceService } from '../src/reference/reference-service.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { httpRig } from './support/http.ts';

let f: Fixture;
let refs: ReferenceService;
beforeEach(() => {
  f = fixture();
  refs = new ReferenceService(f.database.db, f.events, f.projects);
});
afterEach(() => f.cleanup());

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: cleanEnv(),
  });
  if (r.status !== 0) {
    throw new Error(r.stderr);
  }
  return r.stdout;
}

const put = (root: string, rel: string, text = 'x') => {
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), text);
};
/** `git add -A` 가 담을 파일. */
const addable = (root: string) => {
  git(root, 'add', '-A');
  return git(root, 'ls-files', '-z')
    .split('\0')
    .filter((p) => p !== '');
};

function repo(sub = ''): string {
  const top = f.tempDir();
  git(top, 'init', '-q');
  const root = join(top, sub);
  mkdirSync(root, { recursive: true });
  return root;
}

test('등록하고 논문을 넣으면 PDF, 노트, bib 만 빠지고 직접 만든 파일은 남는다', () => {
  const root = repo();
  const p = f.projects.register(root);
  refs.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  put(root, 'references/deep/B.PDF');
  put(root, 'references/reading-list.md');
  put(root, 'paper/fig.pdf');
  expect(existsSync(join(root, 'references/notes/a.md'))).toBe(true);
  expect(addable(root)).toEqual(['paper/fig.pdf', 'references/reading-list.md']);
  expect(referenceGit(root)).toEqual({ state: 'EXCLUDED', problem: null, tracked: [] });
});

test('등록한 뒤에 git init 해도 다음에 논문을 넣거나 상태를 볼 때 제외한다', () => {
  const p = f.project();
  refs.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  expect(referenceGit(p.root).state).toBe('NONE');
  git(p.root, 'init', '-q');
  refs.addPdf(p.id, 'b.pdf', tinyPdf(['y']));
  expect(addable(p.root)).toEqual([]);
});

test('사람이 관리하는 references.bib 는 제외하지 않고 서버의 bib 만 제외한다', () => {
  const root = repo();
  put(root, 'references/references.bib', '@misc{mine}');
  const p = f.projects.register(root);
  refs.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  expect(existsSync(join(root, 'references/research-agent.bib'))).toBe(true);
  expect(addable(root)).toEqual(['references/references.bib']);
  expect(referenceGit(root).tracked).toEqual([]);
});

test('저장소의 하위 폴더, 연결된 작업 트리, 서브모듈', () => {
  const sub = repo('my [study]');
  put(sub, 'references/a.pdf');
  put(sub, '../references/other.pdf');
  excludeReferences(sub);
  expect(addable(join(sub, '..'))).toEqual(['references/other.pdf']);

  const main = repo();
  git(main, 'commit', '-q', '--allow-empty', '-m', 'init');
  const tree = join(f.tempDir(), 'tree');
  git(main, 'worktree', 'add', '-q', tree);
  excludeReferences(tree);
  put(tree, 'references/a.pdf');
  put(main, 'references/a.pdf');
  expect(addable(tree)).toEqual([]);
  expect(addable(main)).toEqual([]);

  const outer = repo();
  git(outer, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', main, 'study');
  const study = join(outer, 'study');
  expect(referenceGit(study).state).toBe('EXCLUDED');
  put(study, 'references/a.pdf');
  expect(addable(study)).toEqual([]);
});

test('이미 추적하는 파일을 찾고, .gitignore 의 예외로 제외가 듣지 않으면 알린다', () => {
  const root = repo();
  put(root, 'references/old.PDF');
  put(root, 'references/notes/old.md');
  put(root, 'references/list.md');
  git(root, 'add', '-A');
  expect(referenceGit(root)).toEqual({
    state: 'EXCLUDED',
    problem: null,
    tracked: ['references/notes/old.md', 'references/old.PDF'],
  });
  // 화면이 알려 주는 명령(web/src/screens/literature/git-notice.ts)이 실제로 듣고 파일은 남는다
  git(root, 'rm', '-q', '-r', '--cached', '--', ':(icase)references/*.pdf', 'references/notes');
  expect(referenceGit(root).tracked).toEqual([]);
  expect(existsSync(join(root, 'references/old.PDF'))).toBe(true);

  put(root, '.gitignore', '!*.PDF\n');
  expect(referenceGit(root)).toMatchObject({ state: 'FAILED', tracked: [] });
  expect(referenceGit(root).problem).toContain('.gitignore');
});

test('사람이 적은 줄은 그대로 두고 우리 구역만 바꾼다. 두 번 해도 같다', () => {
  const mine = '# mine\n*.log';
  const once = withBlock(mine, '', ['references/notes/']);
  expect(once.startsWith('# mine\n*.log\n# >>> ')).toBe(true);
  expect(withBlock(once, '', ['references/notes/'])).toBe(once);
  const two = withBlock(`${once}tail\n`, 'b/', ['references/notes/']);
  const changed = withBlock(two, '', ['x']);
  expect(changed).toContain('\n/x\n');
  expect(changed).toContain('\ntail\n');
  expect(changed).toContain('\n/b/references/notes/\n');
  expect(changed).not.toContain('\n/references/notes/\n');
});

test.skipIf(isWindows())('info/exclude 가 링크면 밖을 쓰지 않고, 등록은 되고, 실패를 알린다', () => {
  const root = repo();
  const outside = join(f.tempDir(), 'outside');
  writeFileSync(outside, 'keep');
  rmSync(join(root, '.git/info/exclude'), { force: true });
  mkdirSync(join(root, '.git/info'), { recursive: true });
  symlinkSync(outside, join(root, '.git/info/exclude'));
  f.projects.register(root);
  expect(readFileSync(outside, 'utf8')).toBe('keep');
  expect(referenceGit(root)).toMatchObject({ state: 'FAILED' });
});

test('깨진 .git 이면 실패로 알린다', () => {
  const p = f.project();
  writeFileSync(join(p.root, '.git'), 'gitdir: /none/such\n');
  expect(referenceGit(p.root)).toMatchObject({ state: 'FAILED', tracked: [] });
});

test('GET /api/projects/:id/references/git', async () => {
  const rig = httpRig();
  try {
    const p = await rig.project();
    const read = () => rig.json<ReferenceGitView>('GET', `/api/projects/${p.id}/references/git`);
    expect((await read()).state).toBe('NONE');
    git(p.root, 'init', '-q');
    put(p.root, 'references/a.pdf');
    expect(await read()).toEqual({ state: 'EXCLUDED', problem: null, tracked: [] });
    git(p.root, 'add', '-f', 'references/a.pdf');
    expect((await read()).tracked).toEqual(['references/a.pdf']);
  } finally {
    await rig.close();
  }
});
