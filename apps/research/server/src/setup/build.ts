import { chmodSync, existsSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { sameFile } from '@forgestead/agent-core/platform/real-path.ts';

import type { SetupFile } from '../api/setup.ts';
import { sh } from '../harness/git.ts';
import { writeInside } from '../project/safe-write.ts';
import { excludeReferences } from '../reference/git-exclude.ts';
import { HOOK_FILES } from './template-files.ts';

const HOOKS_DIR = '.githooks';
const COMMIT_MESSAGE = 'docs: 연구 기준 문서와 규칙 검사를 만든다';
const PYTHON_OK = 'import sys; sys.exit(sys.version_info < (3, 8))';

/**
 * 기준 문서와 훅을 연구 폴더에 쓰고 커밋한다. 커밋할 때 방금 켠 훅이 실제로 돌아 문서를 검사한다. 어디서든 실패하면 만든 것을
 * 모두 되돌린다(있던 파일은 덮어쓰지 않고, 사람이 스테이징해 둔 다른 파일은 커밋에 넣지 않는다).
 */
export async function buildGovernance(root: string, files: readonly SetupFile[]): Promise<void> {
  await requirePython(root);
  const clash = files.filter((f) => !f.append && existsSync(join(root, f.path))).map((f) => f.path);
  if (clash.length > 0) {
    throw new InputError(
      `같은 이름의 파일이 이미 있어 만들지 않았습니다: ${clash.slice(0, 5).join(', ')}. 옮기거나 이름을 바꾼 뒤 다시 시도해 주세요.`,
    );
  }
  const fresh = await prepareRepo(root);
  // 등록할 때는 저장소가 아니었을 수 있다
  excludeReferences(root);
  const paths = files.map((f) => f.path);
  const undo: (() => void | Promise<unknown>)[] = [];
  if (fresh) {
    undo.push(() => rmSync(join(root, '.git'), { recursive: true, force: true }));
  }
  try {
    await requireRepo(root, files);
    for (const f of files) {
      const abs = join(root, f.path);
      const before = f.append ? readFileSync(abs, 'utf8') : null;
      const newDirs = missingDirs(root, f.path);
      undo.push(() => {
        if (before !== null) {
          writeInside(root, f.path, before);
          return;
        }
        rmSync(abs, { force: true });
        removeEmpty(newDirs);
      });
      writeInside(root, f.path, before === null ? f.text : `${before.replace(/\n*$/, '\n')}${f.text}`);
    }
    for (const hook of HOOK_FILES) {
      chmodSync(join(root, hook), 0o755);
    }
    undo.push(() => (fresh ? undefined : git(['reset', '-q', '--', ...paths], root)));
    await must(['add', '--', ...paths], root);
    // Windows 는 파일에 실행 권한이 없어 기록에 직접 적는다
    await must(['add', '--chmod=+x', '--', ...HOOK_FILES], root);
    if ((await git(['config', '--get', 'core.hooksPath'], root)).out.trim() !== HOOKS_DIR) {
      await must(['config', 'core.hooksPath', HOOKS_DIR], root);
      undo.push(() => (fresh ? undefined : git(['config', '--unset', 'core.hooksPath'], root)));
    }
    await must(['commit', '-q', '-m', COMMIT_MESSAGE, '--', ...paths], root);
  } catch (e) {
    for (const step of undo.reverse()) {
      try {
        await step();
      } catch (u) {
        log.warn(`기준 문서 만들기를 되돌리다 실패했습니다: ${(u as Error).message}`);
      }
    }
    throw e;
  }
}

async function requirePython(root: string): Promise<void> {
  for (const py of ['python3', 'python']) {
    if ((await sh([py, '-c', PYTHON_OK], root, 20_000)).code === 0) {
      return;
    }
  }
  throw new InputError('규칙 검사에 Python 3.8 이상이 필요합니다. Python을 설치한 뒤 다시 시도해 주세요.');
}

/** 저장소가 아니면 만든다. 만들었으면 true. */
async function prepareRepo(root: string): Promise<boolean> {
  const top = await git(['rev-parse', '--show-toplevel'], root);
  if (top.code === 127) {
    throw new InputError('git이 없습니다. git을 설치한 뒤 다시 시도해 주세요.');
  }
  if (top.code === 0) {
    if (!sameFile(top.out.trim(), root)) {
      throw new InputError(`이 폴더는 다른 저장소(${top.out.trim()}) 안에 있습니다. 저장소의 맨 위 폴더를 프로젝트로 등록해 주세요.`);
    }
    return false;
  }
  if (existsSync(join(root, '.git'))) {
    throw new InputError(`git 저장소를 읽지 못했습니다: ${top.err.trim().slice(0, 300)}`);
  }
  await must(['init', '-q', '-b', 'main'], root);
  return true;
}

async function requireRepo(root: string, files: readonly SetupFile[]): Promise<void> {
  const branch = (await git(['symbolic-ref', '--short', 'HEAD'], root)).out.trim();
  if (branch !== 'main') {
    throw new InputError(
      `지금 브랜치가 ${branch === '' ? '없습니다' : `${branch}입니다`}. 에이전트는 main을 기준으로 일합니다. main으로 바꾼 뒤 다시 시도해 주세요.`,
    );
  }
  const hooks = (await git(['config', '--get', 'core.hooksPath'], root)).out.trim();
  if (hooks !== '' && hooks !== HOOKS_DIR) {
    throw new InputError(`이미 다른 훅 경로(core.hooksPath: ${hooks})를 쓰고 있어 바꾸지 않았습니다.`);
  }
  for (const key of ['user.name', 'user.email']) {
    if ((await git(['config', '--get', key], root)).out.trim() === '') {
      throw new InputError(`git에 ${key} 설정이 없습니다. 터미널에서 git config --global ${key} "값"으로 설정한 뒤 다시 시도해 주세요.`);
    }
  }
  for (const f of files.filter((x) => x.append)) {
    if ((await must(['status', '--porcelain', '--', f.path], root)).trim() !== '') {
      throw new InputError(`${f.path}에 커밋하지 않은 변경이 있습니다. 먼저 커밋한 뒤 다시 시도해 주세요.`);
    }
  }
}

/** 이 파일을 쓰면 새로 생길 폴더(안쪽부터). */
function missingDirs(root: string, rel: string): string[] {
  const out: string[] = [];
  for (let d = dirname(rel); d !== '.'; d = dirname(d)) {
    if (!existsSync(join(root, d))) {
      out.push(join(root, d));
    }
  }
  return out;
}

function removeEmpty(dirs: readonly string[]): void {
  for (const d of dirs) {
    try {
      rmdirSync(d);
    } catch {
      return; // 다른 파일이 남아 있다(다음 되돌리기가 치운다)
    }
  }
}

function git(args: readonly string[], cwd: string) {
  return sh(['git', ...args], cwd, 300_000);
}

async function must(args: readonly string[], cwd: string): Promise<string> {
  const r = await git(args, cwd);
  if (r.code !== 0) {
    throw new InputError(`git ${args[0]}에 실패해 되돌렸습니다: ${reasonOf(r.err || r.out)}`);
  }
  return r.out;
}

/** 훅의 알림(막지 않은 것)을 빼고 막은 이유만 남긴다. */
function reasonOf(output: string): string {
  const lines = output.trim().split('\n');
  const blocking = lines.filter((l) => !l.startsWith('[규칙 검사] 알림'));
  return (blocking.length > 0 ? blocking : lines).join('\n').slice(0, 1500);
}
