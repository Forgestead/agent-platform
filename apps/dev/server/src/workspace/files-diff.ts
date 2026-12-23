import { rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import type { FileDiffResult, GitDiffResult } from '../api/workspace.ts';
import { DIFF_SAFE, HARDENING } from '../issue/git-hardening.ts';
import { MAX_TEXT_BYTES, relPath, resolveInside } from './files.ts';

/** 파일 하나의 git 변경 내용. */

const MAX_DIFF_CHARS = 400_000;

const GIT_TIMEOUT_MS = 15_000;

/**
 * 두 파일의 차이(통합 diff). 저장소가 아니어도 되도록 `git diff --no-index` 를 쓴다(없는 쪽(null)은 빈 파일과 비교).
 * git 이 없으면 `error`.
 */
export async function fileDiff(before: string | null, after: string | null): Promise<FileDiffResult> {
  let empty: string | null = null;
  try {
    if (before === null || after === null) {
      empty = join(tmpdir(), `dev-agent-empty-${crypto.randomUUID()}.txt`);
      writeFileSync(empty, '', { flag: 'wx' });
    }
    const a = before ?? (empty as string);
    const b = after ?? (empty as string);
    if (statSync(a).size > MAX_TEXT_BYTES || statSync(b).size > MAX_TEXT_BYTES) {
      return { error: '파일이 커서 변경분을 비교하지 않습니다.' };
    }
    // diff 가 있으면 종료 코드 1 이다(--no-index 의 정상 결과)
    const d = await git(dirname(a), true, 'diff', '--no-index', '--no-color', ...DIFF_SAFE, '--', a, b);
    if (d === null) {
      return { error: '변경분을 비교하지 못했습니다(git 을 실행할 수 없습니다).' };
    }
    // 파일 머리(diff --git · --- · +++)에는 보관 폴더의 절대 경로가 들어 있다: 내보내지 않고 첫 변경 묶음(@@)부터만 싣는다
    let diff = d.replaceAll('\r\n', '\n');
    const at = diff.startsWith('@@') ? 0 : diff.indexOf('\n@@');
    diff = at < 0 ? '' : diff.slice(at === 0 ? 0 : at + 1);
    if (diff.length > MAX_DIFF_CHARS) {
      return { git: true, diff: diff.slice(0, MAX_DIFF_CHARS), truncated: true };
    }
    return { git: true, diff };
  } catch {
    return { error: '변경분을 비교하지 못했습니다.' };
  } finally {
    if (empty !== null) {
      rmSync(empty, { force: true, maxRetries: 3 });
    }
  }
}

/**
 * 마지막 커밋 대비 이 파일의 변경분(작업트리 diff). git 저장소가 아니거나 커밋이 없으면 `git=false`.
 * 커밋된 적 없는 새 파일은 diff 가 비므로 `untracked=true` 로 알린다.
 */
export async function gitDiff(root: string, rel: string | null | undefined): Promise<GitDiffResult> {
  const p = resolveInside(root, rel);
  const r = relPath(root, p);
  // git 을 한 번만 부른다(Windows 에서는 git 실행이 건당 1초를 넘기도 한다): 저장소가 아니거나 커밋이 없으면 이 diff 가 실패한다
  const d = await git(root, false, 'diff', '--no-color', ...DIFF_SAFE, 'HEAD', '--', r);
  if (d === null) {
    return { path: r, git: false };
  }
  let untracked: boolean | undefined;
  if (d.trim() === '') {
    const st = await git(root, false, 'status', '--porcelain', '--', r);
    untracked = st !== null && st.startsWith('??');
  }
  const cut = d.length > MAX_DIFF_CHARS;
  return {
    path: r,
    git: true,
    ...(untracked === undefined ? {} : { untracked }),
    ...(cut ? { truncated: true as const } : {}),
    diff: cut ? d.slice(0, MAX_DIFF_CHARS) : d,
  };
}

/**
 * git 실행(조회 전용). 성공하면 표준 출력, 실패(저장소 아님·git 없음·시간 초과)면 null.
 * `diffExit` 가 true 면 종료 코드 1(차이 있음 — `--no-index` 의 정상 결과)도 성공으로 본다.
 * 작업 공간의 `.git/config` 는 세션이 고칠 수 있으므로 fsmonitor·외부 diff·textconv 같은 명령 실행 설정을 끈다(`HARDENING`·`DIFF_SAFE`).
 */
export async function git(cwd: string, diffExit: boolean, ...args: string[]): Promise<string | null> {
  const env = cleanEnv(); // 앱 비밀 변수는 넘기지 않는다
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_OPTIONAL_LOCKS = '0'; // 조회가 저장소의 index.lock 을 잡지 않게(세션이 git 을 쓰는 중일 수 있다)
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_EXTERNAL_DIFF']) {
    delete env[key]; // 앱을 띄운 환경의 값이 다른 저장소·명령을 가리키지 않게
  }
  let child: ReturnType<typeof Bun.spawn<'ignore', 'pipe', 'pipe'>>;
  try {
    child = Bun.spawn(['git', ...HARDENING, '-c', 'core.quotepath=false', ...args], {
      cwd,
      env,
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
  } catch {
    return null; // git 이 없거나 폴더가 없다
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, GIT_TIMEOUT_MS);
  try {
    const [out, , code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (timedOut) {
      return null;
    }
    return code === 0 || (diffExit && code === 1) ? out : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
