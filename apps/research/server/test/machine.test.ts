import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import type { MachineState, RunWait } from '../src/api/harness.ts';
import type { HarnessRunRow } from '../src/db/schema.ts';
import { executorFrom, remotePath, type RunSpec } from '../src/harness/executor.ts';
import { ReadySignal, untilReady } from '../src/harness/run-ready.ts';
import { attemptOf } from '../src/harness/views.ts';
import { MeasureGate } from '../src/machine/measure-gate.ts';
import { disturbances, noisyReasons, parseProbe, probeMachine } from '../src/machine/probe.ts';

const QUIET_PC: MachineState = {
  os: 'Linux',
  cpu: null,
  cores: 8,
  memoryMb: 16000,
  freePercent: 60,
  cpuPercent: 3,
  power: 'ac',
  tools: ['git', 'tar'],
  top: [],
};

test('macOS 출력: 마지막 표본의 CPU와 프로그램 이름(빈칸 포함)을 읽는다', () => {
  const m = parseProbe(
    [
      'os=Darwin 25.1.0',
      'arch=arm64',
      'tool=git',
      'cpu=Apple M4',
      'cores=10',
      'memory=24576',
      'free=41',
      'power=battery',
      '---top',
      'CPU usage: 90.0% user, 9.0% sys, 1.0% idle',
      '%CPU COMMAND',
      '0.0  Google Chrome He',
      'CPU usage: 30.1% user, 10.4% sys, 59.5% idle',
      '%CPU COMMAND',
      '88.0 Google Chrome He',
      '40.2 Google Chrome He',
      '55.0 kernel_task',
      '3.0  Finder',
    ].join('\n'),
  );
  expect(m).toEqual({
    os: 'Darwin 25.1.0 arm64',
    cpu: 'Apple M4',
    cores: 10,
    memoryMb: 24576,
    freePercent: 41,
    cpuPercent: 40.5,
    power: 'battery',
    tools: ['git'],
    top: [{ name: 'Google Chrome He', cpu: 128 }],
  });
  expect(noisyReasons(m).join(' ')).toContain('Google Chrome He');
  expect(disturbances(m)).toHaveLength(2);
});

test('Linux 출력과 빈 출력: 모르는 칸은 비우고 시작을 막지 않는다', () => {
  const m = parseProbe(
    'os=Linux 6.1\ncores=4\nfree=5\n---top\n%Cpu(s):  2.0 us,  1.0 sy,  0.0 ni, 97.0 id,  0.0 wa\n' +
      '  PID USER PR NI VIRT RES SHR S %CPU %MEM TIME+ COMMAND\n  12 me 20 0 1 1 1 R 95.0 0.1 0:01.00 java\n',
  );
  expect(m.cpuPercent).toBe(3);
  expect(m.top).toEqual([{ name: 'java', cpu: 95 }]);
  expect(noisyReasons(m)).toEqual(['남은 메모리가 5%입니다.']);
  // 실험 자신일 수 있는 프로그램은 방해로 적지 않는다
  expect(disturbances(m)).toEqual([]);
  expect(noisyReasons(parseProbe(''))).toEqual([]);
});

test('이 PC를 실제로 잰다', async () => {
  const m = await probeMachine(null);
  expect(m?.cores).toBeGreaterThan(0);
  expect(m?.os).not.toBe('');
});

test('측정 실험: 도는 에이전트가 끝나기를 기다리고, 바쁜 동안은 놓아주고, 시작하면 새 차례를 붙잡는다', async () => {
  const gate = new MeasureGate();
  const ctx = { signal: new AbortController().signal, emit: () => {} };
  const agent = Promise.withResolvers<void>();
  const first = gate.run(ctx, false, () => agent.promise);
  const waits: RunWait[] = [];
  let busy = true;
  const ready = untilReady({
    kind: 'measure',
    host: null,
    gate,
    probe: () => Promise.resolve(busy ? { ...QUIET_PC, cpuPercent: 80 } : QUIET_PC),
    retryMs: 20,
    signal: new ReadySignal(),
    lastMs: 40 * 60_000,
    closed: () => null,
    onWait: (w) => waits.push(w),
  });
  await Bun.sleep(5);
  expect(waits.map((w) => w.kind)).toEqual(['agents']);
  agent.resolve();
  await first;
  await Bun.sleep(5);
  expect(waits.at(-1)).toMatchObject({ kind: 'machine', text: expect.stringContaining('40분') });
  // 바빠서 못 하는 동안 다른 에이전트가 돈다
  await gate.run(ctx, false, () => Promise.resolve());
  busy = false;
  const got = await ready;
  expect(got?.machine).toEqual(QUIET_PC);

  let ran = false;
  const held = gate.run(ctx, false, () => Promise.resolve((ran = true)));
  await gate.run(ctx, true, () => Promise.resolve());
  expect([ran, gate.talks]).toEqual([false, 1]);
  got?.release();
  await held;
  expect(ran).toBe(true);
});

test('기다리는 에이전트 차례를 중단하면 바로 풀린다', async () => {
  const gate = new MeasureGate();
  gate.hold();
  const stop = new AbortController();
  const held = gate.run({ signal: stop.signal, emit: () => {} }, false, () => Promise.resolve());
  stop.abort();
  await expect(held).rejects.toThrow();
});

test('서버에 연결되지 않으면 「지금 시작」으로도 넘기지 않고, 취소하면 시작하지 않는다', async () => {
  const signal = new ReadySignal();
  const waits: RunWait[] = [];
  const ready = untilReady({
    kind: 'compute',
    host: 'lab',
    gate: new MeasureGate(),
    probe: () => Promise.resolve(null),
    retryMs: 5,
    signal,
    lastMs: null,
    closed: () => null,
    onWait: (w) => waits.push(w),
  });
  signal.force();
  await Bun.sleep(20);
  expect(waits.at(-1)?.kind).toBe('offline');
  signal.cancel();
  expect(await ready).toBeNull();
});

test('시도 횟수: 같은 프로필에서 주장이 겹치는 실행만 센다', () => {
  const run = (id: number, claims: string[], purpose: 'judge' | 'explore', state = 'DONE') =>
    ({ id, claims, purpose, state }) as unknown as HarnessRunRow;
  const runs = [run(1, ['H1'], 'explore'), run(2, ['H2'], 'explore'), run(3, ['H1', 'H2'], 'judge', 'FAILED'), run(4, ['H1'], 'judge')];
  expect(attemptOf(runs[2]!, runs)).toEqual({ no: 3, total: 4, judged: 2, failed: 1 });
  expect(attemptOf(runs[3]!, runs)).toEqual({ no: 3, total: 3, judged: 2, failed: 1 });
});

test('서버 주소와 경로: 옵션으로 읽힐 주소는 받지 않고 ~/ 는 홈으로 푼다', () => {
  expect(() => executorFrom('ssh:-oProxyCommand=x:/a')).toThrow();
  expect(executorFrom('ssh:me@lab-pc:~/MSA').host).toBe('me@lab-pc');
  expect(remotePath('~/my study')).toBe(`"$HOME"/'my study'`);
});

// ── 원격 실행: `ssh` 자리에 마지막 인자를 이 PC 의 셸로 돌리는 대역을 둔다. 진짜 서버처럼, 실험은 대역이 죽어도 계속 돈다
const FAKE_SSH = `#!/bin/sh
for a; do last=$a; done
[ "$last" = "sh -s" ] && exec sh -s
code=$(mktemp)
( ( sh -c "$last"; echo $? > "$code" ) & )
while [ ! -s "$code" ]; do sleep 0.05; done
exit "$(cat "$code")"
`;
let dir = '';
const PATH = process.env['PATH'];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ra-ssh-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin/ssh'), FAKE_SSH);
  chmodSync(join(dir, 'bin/ssh'), 0o755);
  process.env['PATH'] = `${join(dir, 'bin')}:${PATH}`;
});
afterEach(() => {
  process.env['PATH'] = PATH;
  rmSync(dir, { recursive: true, force: true });
});

async function remote(command: string[]): Promise<{ spec: RunSpec; repo: string }> {
  const git = (cwd: string, ...args: string[]) =>
    Bun.$`git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false ${args}`.cwd(cwd).quiet().text();
  const [origin, repo, worktree] = ['origin.git', 'repo', 'wt'].map((d) => join(dir, d)) as [string, string, string];
  await git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
  await git(dir, 'clone', '-q', origin, worktree);
  writeFileSync(join(worktree, 'a.txt'), 'a');
  await git(worktree, 'add', '-A');
  await git(worktree, 'commit', '-qm', 'a');
  await git(worktree, 'push', '-q', 'origin', 'HEAD:main');
  await git(dir, 'clone', '-q', origin, repo);
  const sha = (await git(worktree, 'rev-parse', 'HEAD')).trim();
  const runDir = `results/${Date.now()}`;
  return { spec: { runId: 1, worktree, branch: 'main', sha, command, runDir, logPath: join(dir, 'run.log') }, repo };
}

test('원격 실행: 서버에서 돌리고, 도는 중에 원장을 읽고, 결과 파일을 가져온다', async () => {
  const { spec, repo } = await remote(['sh', '-c', 'echo 1 > "$0/out.txt"; sleep 1', '{runDir}']);
  const at = { ...spec, command: spec.command.map((c) => c.replace('{runDir}', spec.runDir)) };
  const ex = executorFrom(`ssh:lab:${repo}`);
  const handle = ex.start(at);
  await Bun.sleep(700);
  expect(await ex.read?.(`${spec.runDir}/out.txt`)).toBe('1\n');
  expect(await handle.done).toEqual({ code: 0, error: null });
  expect(readFileSync(join(spec.worktree, spec.runDir, 'out.txt'), 'utf8')).toBe('1\n');
});

test('원격 중단: 서버에서 도는 프로그램까지 멈춘다', async () => {
  const beat = join(dir, 'beat');
  const { spec, repo } = await remote(['sh', '-c', `(while :; do date +%s%N > ${beat}; sleep 0.1; done)`]);
  const handle = executorFrom(`ssh:lab:${repo}`).start(spec);
  while (!existsSync(beat)) {
    await Bun.sleep(20);
  }
  handle.stop();
  expect((await handle.done).error).toBe('사람이 멈췄습니다.');
  const last = readFileSync(beat, 'utf8');
  await Bun.sleep(300);
  expect(readFileSync(beat, 'utf8')).toBe(last);
}, 15_000);
