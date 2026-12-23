import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { canPush, type GitFn, isSourceRepo, locateRepo, parseStatus, pushRepo, readRepoStatus, runCommand } from '../src/maintain/repo.ts';
import { cleanEnv } from '../src/platform/child-env.ts';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function sourceRepo(name = 'x-agent-server'): string {
  const dir = mkdtempSync(join(tmpdir(), 'maintain-repo-'));
  made.push(dir);
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, 'server', 'src'), { recursive: true });
  writeFileSync(join(dir, 'server', 'src', 'main.ts'), '');
  writeFileSync(join(dir, 'server', 'package.json'), JSON.stringify({ name }));
  return dir;
}

describe('소스 저장소 찾기', () => {
  const base = { repoDir: null, serverPackage: 'x-agent-server', envKey: 'X_AGENT_MAINTAIN_REPO_DIR' };

  test('홈이 server/ 면 그 위 폴더를, 저장소 루트면 그 폴더를 쓴다', () => {
    const repo = sourceRepo();
    expect(locateRepo({ ...base, home: join(repo, 'server') })).toEqual({ repo });
    expect(locateRepo({ ...base, home: repo })).toEqual({ repo });
  });

  test('다른 제품의 저장소는 쓰지 않는다', () => {
    const other = sourceRepo('y-agent-server');
    expect(isSourceRepo(other, 'x-agent-server')).toBe(false);
    expect(locateRepo({ ...base, home: other })).toHaveProperty('reason');
    expect(locateRepo({ ...base, home: '/nowhere', repoDir: other })).toHaveProperty('reason');
  });

  test('합친 저장소에서는 apps/<제품> 을 쓰고, 그냥 위에 있는 .git 은 받지 않는다', () => {
    const root = mkdtempSync(join(tmpdir(), 'maintain-mono-'));
    made.push(root);
    const app = join(root, 'apps', 'x');
    mkdirSync(join(app, 'server', 'src'), { recursive: true });
    writeFileSync(join(app, 'server', 'src', 'main.ts'), '');
    writeFileSync(join(app, 'server', 'package.json'), JSON.stringify({ name: 'x-agent-server' }));
    mkdirSync(join(root, '.git'));
    expect(locateRepo({ ...base, home: join(app, 'server') })).toHaveProperty('reason');
    writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['apps/*/server'] }));
    expect(locateRepo({ ...base, home: join(app, 'server') })).toEqual({ repo: app });
  });

  test('설정에 적은 경로를 쓴다', () => {
    const repo = sourceRepo();
    expect(locateRepo({ ...base, home: '/nowhere', repoDir: repo })).toEqual({ repo });
  });
});

describe('저장소 상태', () => {
  test('브랜치, 앞섬, 뒤처짐, 바뀐 파일을 읽는다', () => {
    expect(parseStatus('## main...origin/main [ahead 2, behind 1]\n M server/a.ts\n?? 새 파일.md\n')).toEqual({
      branch: 'main',
      upstream: 'origin/main',
      ahead: 2,
      behind: 1,
      gone: false,
      files: ['server/a.ts', '새 파일.md'],
    });
  });

  test('올릴 것이 있는지: 새 브랜치, 앞선 브랜치, 원격이 지워진 브랜치만', () => {
    const can = (head: string) => canPush(parseStatus(head));
    expect(can('## feature/x')).toBe(true);
    expect(can('## main...origin/main [ahead 1]')).toBe(true);
    expect(can('## fix/y...origin/fix/y [gone]')).toBe(true);
    expect(can('## main...origin/main')).toBe(false);
    expect(can('## HEAD (no branch)')).toBe(false);
  });

  test('git 이 실패하면 error 에 싣는다', async () => {
    const git: GitFn = async () => ({ exit: 128, out: '', err: 'fatal: 깨짐' });
    expect((await readRepoStatus('/r', git)).error).toBe('fatal: 깨짐');
  });

  test('푸시는 지금 브랜치를 강제 없이 올린다', async () => {
    const calls: string[] = [];
    const git: GitFn = async (_repo, _ms, args) => {
      calls.push(args.join(' '));
      return { exit: 0, out: args[0] === 'status' ? '## feature/x' : '', err: '' };
    };
    expect(await pushRepo('/r', git)).toEqual({ ok: true, result: 'feature/x 브랜치를 origin 에 올렸습니다.' });
    expect(calls).toEqual(['status --porcelain=v1 -b', 'push -u origin feature/x']);
  });
});

test('상한을 넘긴 명령은 기다리지 않고 던진다', async () => {
  const started = Date.now();
  const cmd = [process.execPath, '--no-env-file', '-e', 'setTimeout(() => {}, 20000)'];
  await expect(runCommand(cmd, tmpdir(), cleanEnv(), 200, '시험')).rejects.toThrow('시험 타임아웃');
  expect(Date.now() - started).toBeLessThan(10_000);
});
