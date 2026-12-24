import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import type { ReferenceGitView } from '../api/views.ts';
import { existsNoFollow, hasMark, writeInside } from '../project/safe-write.ts';
import { BIB_FILE, BIB_MARK, bibTarget, NOTES_DIR, SERVER_BIB_FILE } from './bib.ts';
import { REFERENCES_DIR } from './pdf-file.ts';

/**
 * 논문 파일(PDF, 노트, 서버가 만든 bib)이 실수로 커밋되어 GitHub 에 올라가지 않게 git 에서 제외한다. 파일은 그대로 둔다.
 * 사용자의 `.gitignore` 를 고치지 않고 그 클론에만 걸리는 `info/exclude` 에 적는다. 이 파일은 같은 클론의 작업 트리가 함께
 * 쓰므로 에이전트의 자동 커밋(`git add -A`)에도 걸린다. 이미 추적하는 파일에는 듣지 않아 {@link referenceGit} 이 따로 찾는다.
 */

const GIT_TIMEOUT_MS = 5000;
const EXCLUDE_FILE = 'info/exclude';

interface Repo {
  /** 작업 트리들이 함께 쓰는 git 폴더(절대 경로). */
  readonly commonDir: string;
  /** 저장소 맨 위에서 본 프로젝트 폴더(`study/`). 맨 위면 빈 글. */
  readonly prefix: string;
}

function git(root: string, args: readonly string[]): string | null {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', '-C', root, ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
    env: cleanEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return r.error !== undefined || r.status !== 0 ? null : r.stdout;
}

/** 폴더나 그 위에 `.git`(폴더, 또는 작업 트리와 서브모듈의 파일)이 있는가. 없으면 git 을 부르지 않는다. */
function hasGit(root: string): boolean {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) {
      return true;
    }
    if (dirname(dir) === dir) {
      return false;
    }
  }
}

function openRepo(root: string): Repo {
  const out = git(root, ['rev-parse', '--git-common-dir', '--show-prefix']);
  const [common = '', prefix = ''] = (out ?? '').split('\n');
  if (common === '') {
    throw new Error('git 저장소를 읽지 못했습니다');
  }
  return { commonDir: resolve(root, common), prefix };
}

/** 제외할 경로(프로젝트 폴더 기준). 사람이 관리하는 `references.bib` 는 넣지 않는다. */
function excluded(root: string): string[] {
  return [`${REFERENCES_DIR}/**/*.[pP][dD][fF]`, `${NOTES_DIR}/`, SERVER_BIB_FILE, ...(bibTarget(root) === BIB_FILE ? [BIB_FILE] : [])];
}

/** 저장소 안의 우리 구역만 바꾼 `info/exclude`. 나머지 줄은 그대로 둔다. */
export function withBlock(text: string, prefix: string, paths: readonly string[]): string {
  const name = `Research Agent: /${prefix}${REFERENCES_DIR}/`;
  const start = `# >>> ${name}`;
  const end = `# <<< ${name}`;
  const at = prefix.replace(/[\\*?[\]]/g, '\\$&');
  const block = [start, ...paths.map((p) => `/${at}${p}`), end];
  const lines = text.split('\n');
  const from = lines.indexOf(start);
  const to = lines.indexOf(end, from + 1);
  if (from >= 0 && to > from) {
    return [...lines.slice(0, from), ...block, ...lines.slice(to + 1)].join('\n');
  }
  return `${text === '' || text.endsWith('\n') ? text : `${text}\n`}${block.join('\n')}\n`;
}

function apply(root: string): Repo {
  const repo = openRepo(root);
  const file = join(repo.commonDir, EXCLUDE_FILE);
  // UTF-8 이 아닌 줄도 바이트 그대로 남게 latin1 로 읽고 쓴다
  const before = existsNoFollow(file) ? readFileSync(file, 'latin1') : '';
  const bytes = (s: string) => Buffer.from(s, 'utf8').toString('latin1');
  const after = withBlock(before, bytes(repo.prefix), excluded(root));
  if (after !== before) {
    writeInside(repo.commonDir, EXCLUDE_FILE, Buffer.from(after, 'latin1'));
  }
  return repo;
}

/** 논문 파일을 git 에서 제외한다. 못 해도 부르는 일(등록, 기록)은 막지 않는다. 이유는 로그와 화면의 경고에 남는다. */
export function excludeReferences(root: string): void {
  if (!hasGit(root)) {
    return;
  }
  try {
    apply(root);
  } catch (e) {
    log.warn(`논문 파일을 git 에서 제외하지 못했습니다(${root}): ${(e as Error).message}`);
  }
}

function list(root: string, args: readonly string[], paths: readonly string[]): string[] {
  const out = git(root, ['ls-files', '-z', ...args, '--', ...paths]);
  if (out === null) {
    throw new Error('git 파일 목록을 읽지 못했습니다');
  }
  return out.split('\0').filter((p) => p !== '');
}

/**
 * 제외를 다시 맞추고(등록한 뒤에 `git init` 한 폴더) 남은 문제를 찾는다: git 이 이미 추적하는 논문 파일, `.gitignore` 의 예외
 * 규칙처럼 제외가 듣지 않는 까닭.
 */
export function referenceGit(root: string): ReferenceGitView {
  if (!hasGit(root)) {
    return { state: 'NONE', problem: null, tracked: [] };
  }
  let problem: string | null = null;
  let tracked: string[] = [];
  try {
    apply(root);
  } catch (e) {
    problem = (e as Error).message.replace(/\.$/, '');
  }
  try {
    const paths = [
      `:(glob,icase)${REFERENCES_DIR}/**/*.pdf`,
      NOTES_DIR,
      SERVER_BIB_FILE,
      ...(hasMark(join(root, BIB_FILE), BIB_MARK) ? [BIB_FILE] : []),
    ];
    tracked = list(root, ['--cached'], paths);
    if (problem === null && list(root, ['--others', '--exclude-standard'], paths).length > 0) {
      problem = '.gitignore의 예외 규칙(!로 시작하는 줄)이 제외 설정보다 먼저 적용됩니다';
    }
  } catch (e) {
    problem ??= (e as Error).message;
  }
  return { state: problem === null ? 'EXCLUDED' : 'FAILED', problem, tracked };
}
