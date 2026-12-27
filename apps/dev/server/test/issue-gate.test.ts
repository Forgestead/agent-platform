import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { githubConfig } from '../src/config/github.ts';
import { IssueGate } from '../src/issue/gate.ts';
import { GitRunner } from '../src/issue/git-runner.ts';
import { VerifyService } from '../src/issue/verify.ts';
import { harness, result } from './support/issue-harness.ts';

/** 진짜 git, 진짜 npm(의존성 없는 프로젝트라 네트워크를 쓰지 않는다). */
let tmp: string;
let dir: string;
let git: GitRunner;
let gate: IssueGate;
let command: string | null;
const told: string[] = [];
const session = { id: 1, projectPath: 'acme/shop', issueNumber: 7, baseBranch: 'main', defaultBranch: 'main' };

const sh = (cwd: string, ...cmd: string[]): string => {
  const p = Bun.spawnSync(cmd, { cwd, env: cleanEnv(), stdout: 'pipe', stderr: 'pipe' });
  if (p.exitCode !== 0) {
    throw new Error(`${cmd.join(' ')} 실패: ${p.stderr.toString()}`);
  }
  return p.stdout.toString();
};
const put = (at: string, path: string, text: string) => {
  mkdirSync(dirname(join(at, path)), { recursive: true });
  writeFileSync(join(at, path), text);
};
/** 값이 틀리면 줄마다 알리고 실패하는 시험. */
const TEST_JS = `let bad = 0;
for (const [name, want] of [['a', 1], ['b', 1]]) {
  if (require('./' + name + '.js') !== want) { console.log('not ok ' + name); bad = 1; }
}
require('fs').writeFileSync('made-by-test.txt', 'x');
process.exit(bad);
`;

beforeEach(async () => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'issue-gate-')));
  const seed = join(tmp, 'seed');
  sh(tmp, 'git', 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  sh(tmp, 'git', 'clone', '-q', join(tmp, 'origin.git'), seed);
  put(seed, 'package.json', '{"name":"x","version":"1.0.0","scripts":{"test":"node test.js"}}');
  put(seed, 'test.js', TEST_JS);
  put(seed, 'a.js', 'module.exports = 1;\n');
  put(seed, 'b.js', 'module.exports = 0;\n'); // 처음부터 실패한다
  sh(seed, 'git', 'add', '-A');
  sh(seed, 'git', '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '-m', 'init');
  sh(seed, 'git', 'push', '-q', 'origin', 'HEAD:main');
  git = new GitRunner({
    workDir: join(tmp, 'work'),
    issue: { gitUserName: 'bot', gitUserEmail: 'bot@x', prefixes: ['fix'] },
    github: githubConfig('', undefined),
  });
  dir = await git.prepare('acme/shop', join(tmp, 'origin.git'), 'main', 7);
  command = null;
  told.length = 0;
  const verifier = new VerifyService({
    enabled: true,
    commands: '',
    commandTimeoutMs: 60_000,
    maxRetries: 2,
    reviewer: true,
    tools: [],
  });
  gate = new IssueGate({
    git,
    events: {
      emit: (sessionId, kind, message, detail) => {
        told.push(message ?? '');
        return { id: told.length, sessionId, kind, message: message ?? null, detail: detail ?? null, createdAt: '' } as never;
      },
    },
    on: () => true,
    command: () => command,
    fileChecks: (at, files, aborted) => verifier.fileChecks(at, files, aborted),
    timeoutMs: 60_000,
  });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const run = () => gate.runChecks(session, dir, () => false);
const line = (c: { name: string; ok: boolean; skipped: boolean }) => `${c.skipped ? 'SKIP' : c.ok ? 'OK' : 'FAIL'} ${c.name}`;

describe('검사 관문', () => {
  test('수정 전부터 있던 실패는 막지 않고, 새 실패만 실패다. 세션 작업트리에는 아무것도 남지 않는다', async () => {
    put(dir, 'new.txt', '새 파일');
    const known = await run();
    expect(known.map(line)[1]).toBe('SKIP 테스트: npm run test');
    expect(known[1]!.output).toContain('수정 전 코드에서도 같은 실패입니다');

    put(dir, 'a.js', 'module.exports = 2;\n');
    const broken = await run();
    expect(broken.map(line)[1]).toBe('FAIL 테스트: npm run test');
    expect(broken[1]!.output).toBe('새 실패 1개(수정 전에도 있던 실패는 뺐습니다)\nnot ok a');

    sh(dir, 'git', 'checkout', '--', 'a.js'); // 손으로 되돌려 쓰면 줄 끝이 CRLF 인 Windows 에서 바뀐 파일로 남는다
    put(dir, 'b.js', 'module.exports = 1;\n');
    expect((await run()).map(line)[1]).toBe('OK 테스트: npm run test');
    expect((await git.changedFiles(dir)).sort()).toEqual(['b.js', 'new.txt']);
    expect(sh(dir, 'git', 'diff', '--cached', '--name-only')).toBe('');
  }, 60_000);

  test('이번에 쓴 시험이 수정 전 코드에서도 통과하면 알린다', async () => {
    const seed = join(tmp, 'seed');
    put(seed, 'b.js', 'module.exports = 1;\n');
    put(seed, 'test.js', "for (const f of require('fs').readdirSync('test')) require('./test/' + f);\n");
    put(seed, 'test/old.js', "if (require('../a.js') !== 1) throw new Error('old');\n");
    sh(seed, 'git', 'add', '-A');
    sh(seed, 'git', '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '-m', 'tests');
    sh(seed, 'git', 'push', '-q', 'origin', 'HEAD:main');
    dir = await git.prepare('acme/shop', join(tmp, 'origin.git'), 'main', 7);
    const last = async () => (await run()).at(-1)!;

    put(dir, 'b.js', 'module.exports = 2;\n');
    expect(line(await last())).toBe('OK 테스트: npm run test'); // 시험을 바꾸지 않았으면 보지 않는다
    put(dir, 'test/[b] new.js', "if (require('../b.js') !== 2) throw new Error('b');\n");
    expect(line(await last())).toBe('OK 새 시험이 수정 전 코드에서 실패하는지 — 테스트: npm run test');
    put(dir, 'test/[b] new.js', "if (require('../b.js') < 1) throw new Error('b');\n");
    const weak = await last();
    expect([weak.ok, weak.skipped, weak.hold]).toEqual([true, true, undefined]);
    expect(weak.output).toBe('이번에 쓰거나 고친 시험이 수정 전 코드에서도 통과합니다\ntest/[b] new.js');
    // 지운 시험은 수정 전 코드에서도 지우고 돌린다
    rmSync(join(dir, 'test/old.js'));
    put(dir, 'a.js', 'module.exports = 3;\n');
    expect((await last()).output).toContain('test/old.js');
    expect((await git.changedFiles(dir)).length).toBe(4);
  }, 60_000);

  test('세션이 고친 스크립트가 돌릴 검사를 정하지 못하고, 고친 것은 사람이 보게 표시한다', async () => {
    put(dir, 'package.json', '{"name":"x","version":"1.0.0","scripts":{"test":"exit 0"}}');
    const checks = await run();
    expect(checks.map((c) => [line(c), c.hold === true]).at(-1)).toEqual(['SKIP 검사 설정 변경', true]);
    expect(checks.at(-1)!.output).toContain('package.json');
    // 스크립트를 지워도 계획은 수정 전 코드의 것이다
    put(dir, 'package.json', '{"name":"x","version":"1.0.0"}');
    expect((await run()).map(line)[1]).toBe('FAIL 테스트: npm run test'); // Missing script
  }, 60_000);

  test('package.json 밖의 스크립트는 문법을 보고 JSP 는 건너뜀으로 알린다', async () => {
    const seed = join(tmp, 'seed');
    sh(seed, 'git', 'rm', '-q', 'package.json');
    sh(seed, 'git', '-c', 'user.name=t', '-c', 'user.email=t@x', 'commit', '-q', '-m', 'no package');
    sh(seed, 'git', 'push', '-q', 'origin', 'HEAD:main');
    dir = await git.prepare('acme/shop', join(tmp, 'origin.git'), 'main', 8);
    put(dir, 'webapp/list.js', 'function (');
    put(dir, 'webapp/list.jsp', '<html/>');
    const checks = await gate.runChecks({ ...session, issueNumber: 8 }, dir, () => false);
    expect(checks.map(line)).toEqual(['FAIL JS 문법(node --check) 1개', 'SKIP JSP 컴파일 1개']);
  }, 60_000);

  test('정해 둔 명령이 있으면 그것으로, 정리하면 작업트리도 지운다', async () => {
    command = 'node a.js';
    expect((await run()).map(line)).toEqual([
      'OK 의존성 설치: npm install --no-package-lock --no-audit --no-fund',
      'OK 검사 명령: node a.js',
    ]);
    expect(gate.tools(session)).toContain('Bash(node a.js:*)');
    expect(existsSync(`${dir}__gate`)).toBe(true);
    await git.cleanup('acme/shop', 7);
    expect(existsSync(`${dir}__gate`)).toBe(false);
  }, 60_000);

  test('준비하지 못하면 통과로 적지 않고 사람이 보게 한다', async () => {
    const [c] = await gate.runChecks({ ...session, baseBranch: 'none' }, dir, () => false);
    expect([c!.skipped, c!.hold]).toEqual([true, true]);
    expect(told).toContain('검사를 준비하지 못했습니다');
  });
});
