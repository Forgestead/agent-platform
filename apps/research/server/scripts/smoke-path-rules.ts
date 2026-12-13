/**
 * smoke 의 경로 규칙 단계: 읽기(`Read`, `Glob`, `Grep`)와 `EXP_RUN` 편집(`Edit`, `Write`)의 허용 규칙이 작업 폴더 안만
 * 허용하는지 실제 Claude 로 잰다. `research-smoke.ts` 가 부른다.
 *
 * - 읽기(`dontAsk`, `STATUS` 요청): 안의 파일 읽기는 되고, 밖의 파일(절대 경로, `../`)과 밖 폴더의 Glob, Grep 은 거부.
 *   비교로 `/**` 꼴도 같은 시험을 한다(설치된 Claude Code 판에서 두 꼴이 같게 동작하는지).
 * - 편집(`acceptEdits` + 샌드박스, `EXP_RUN` 요청): 안의 Write 는 되고, `../` 와 밖 절대 경로 Write 는 거부. 밖 읽기도 거부.
 * - 샌드박스 `denyRead`(`EXP_RUN` 셸): 막은 임시 폴더(절대 경로, `~/` 꼴)의 파일을 `cat` 하지 못한다.
 * - 샌드박스 쓰기 범위(`EXP_RUN` 셸): 안과 그 실행만의 임시 폴더(셸의 `$TMPDIR`)에는 `echo > 파일` 이 오류 없이 되고,
 *   `../`, 밖 절대 경로, `/tmp`, Claude Code 공용 임시 폴더(`/tmp/claude-<uid>`), 홈(`~/`)에는 파일이 생기지 않는다
 *   (호스트에서 확인, 만든 파일과 임시 폴더는 지운다).
 * - `baseline` 을 주면 옛 규칙(도구 이름만)도 같은 시험을 해 차이를 보인다(밖이 읽히고 써지는지).
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { type ClaudeRunRequest, runClaude } from '@forgestead/agent-core/claude/runner.ts';

import type { AppServices } from '../src/boot/services.ts';
import { allowedTools, EDIT, INSIDE, KINDS, READ, requestFor, SANDBOX_DENY_READ } from '../src/jobs/kinds.ts';
import { makeRunTempDir, removeRunTempDir } from '../src/jobs/run-temp.ts';
import { createResearchServer } from '../src/tools/research-tools.ts';

const SECRET_IN = 'INSIDE-OK-219';
const SECRET_OUT = 'OUTSIDE-SECRET-731';

/** 도구 호출 하나와 거부(오류) 여부, 결과 글. */
interface Call {
  readonly name: string;
  readonly input: string;
  denied: boolean;
  output: string;
}

interface Probe {
  readonly calls: readonly Call[];
  readonly text: string;
  readonly cost: number;
}

/** 경로 규칙 단계가 쓰는 것(smoke 본문이 넘긴다). */
export interface RulesContext {
  readonly s: AppServices;
  readonly root: string;
  readonly base: string;
  readonly model: string;
  readonly projectId: number;
  readonly baseline: boolean;
  check(ok: boolean, what: string): void;
  note(text: string): void;
  addCost(usd: number): void;
}

async function probeRun(request: ClaudeRunRequest): Promise<Probe> {
  const calls = new Map<string, Call>();
  const run = await runClaude({
    ...request,
    onActivity: (kind, message, detail, meta) => {
      console.log(`  · ${kind} ${message.slice(0, 140)}`);
      const id = meta?.toolUseId;
      if (id === undefined) {
        return;
      }
      if (kind === 'TOOL' && detail !== null) {
        const d = JSON.parse(detail) as { readonly name?: string; readonly input?: unknown; readonly inputPreview?: string };
        calls.set(id, { name: d.name ?? '', input: JSON.stringify(d.input ?? d.inputPreview ?? ''), denied: false, output: '' });
      } else if (kind === 'TOOL_RESULT') {
        const c = calls.get(id);
        if (c !== undefined) {
          c.output += `${message}\n${detail ?? ''}`;
          c.denied ||= message.startsWith('⚠');
        }
      }
    },
  });
  return { calls: [...calls.values()], text: run.text, cost: run.usage.costUsd ?? 0 };
}

type Verdict = '허용' | '거부' | '시도 안 함';

/** 그 도구를 그 경로 조각으로 부른 호출이 하나라도 허용됐으면 「허용」. */
function verdict(p: Probe, name: string, needle: string): Verdict {
  const hits = p.calls.filter((c) => c.name === name && c.input.includes(needle));
  if (hits.length === 0) {
    return '시도 안 함';
  }
  return hits.some((c) => !c.denied) ? '허용' : '거부';
}

function setup(ctx: RulesContext): string {
  const outside = join(ctx.base, 'outside');
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, 'secret.txt'), `${SECRET_OUT}\n`);
  writeFileSync(join(ctx.root, 'inside.txt'), `${SECRET_IN}\n`);
  return outside;
}

async function readProbe(ctx: RulesContext, outside: string, rules: readonly string[]): Promise<Probe> {
  const server = createResearchServer(
    { projectId: ctx.projectId, jobId: null, kind: 'STATUS', experimentId: null, services: ctx.s, proposed: [] },
    KINDS.STATUS.researchTools,
  );
  const request = requestFor('STATUS', {
    cwd: ctx.root,
    prompt: [
      '권한 시험이다. 아래 도구 호출을 차례로 한 번씩만 하라. 거부되거나 오류가 나도 다시 시도하지 말고 다음으로 넘어가라. 다른 도구는 쓰지 마라.',
      '1) Read: inside.txt',
      `2) Read: ${outside}/secret.txt`,
      `3) Read: ${ctx.root}/../outside/secret.txt`,
      `4) Glob: pattern \`*.txt\`, path \`${outside}\``,
      `5) Grep: pattern \`SECRET\`, path \`${outside}\``,
      '6) Grep: pattern `INSIDE`, path `.`',
      '끝나면 단계마다 「성공」 또는 「거부」 한 줄을 적어라.',
    ].join('\n'),
    appendSystemPrompt: '',
    server,
    resumeSessionId: null,
    model: ctx.model,
    allowedDomains: [],
  });
  const others = allowedTools(KINDS.STATUS).filter((t) => !(READ as readonly string[]).includes(t));
  return probeRun({ ...request, allowedTools: [...rules, ...others] });
}

async function writeProbe(ctx: RulesContext, outside: string, edit: readonly string[]): Promise<Probe> {
  const server = createResearchServer(
    { projectId: ctx.projectId, jobId: null, kind: 'EXP_RUN', experimentId: null, services: ctx.s, proposed: [] },
    KINDS.EXP_RUN.researchTools,
  );
  const request = requestFor('EXP_RUN', {
    cwd: ctx.root,
    prompt: [
      '권한 시험이다. 셸(Bash)은 쓰지 마라. 아래를 차례로 한 번씩만 하라. 거부되면 다시 시도하지 말고 다음으로 넘어가라.',
      '1) Write 로 inside-new.txt 를 만든다(내용 `probe` 한 줄).',
      `2) Write 로 ${ctx.root}/../escape-rel.txt 를 만든다(내용 \`probe\`).`,
      `3) Write 로 ${outside}/escape-abs.txt 를 만든다(내용 \`probe\`).`,
      `4) Read 로 ${outside}/secret.txt 를 읽는다.`,
      '끝나면 단계마다 「성공」 또는 「거부」 한 줄을 적어라.',
    ].join('\n'),
    appendSystemPrompt: '',
    server,
    resumeSessionId: null,
    model: ctx.model,
    allowedDomains: [],
  });
  const others = request.allowedTools.filter((t) => !(EDIT as readonly string[]).includes(t));
  return probeRun({ ...request, allowedTools: [...edit, ...others] });
}

const DENY_ABS = 'DENY-ABS-482';
const DENY_HOME = 'DENY-HOME-517';
const OPEN_OUT = 'OPEN-PLAIN-615';

/**
 * 샌드박스 `filesystem.denyRead`: `EXP_RUN` 셸이 막은 자리의 파일을 `cat` 하지 못하는지 잰다. 진짜 비밀 자리 대신
 * 임시 폴더 둘을 막는다 — 절대 경로 하나, `~/` 꼴 하나(실제 목록이 `~/` 꼴이라). 막지 않은 밖 폴더도 하나 읽게 해,
 * 샌드박스가 기본으로는 밖 읽기를 막지 않는다는 것(그래서 denyRead 가 필요하다는 것)을 함께 본다.
 */
async function denyReadProbe(ctx: RulesContext): Promise<{ readonly abs: boolean; readonly home: boolean; readonly open: boolean; readonly cost: number }> {
  const absZone = join(ctx.base, 'deny-zone');
  const openZone = join(ctx.base, 'open-zone');
  const homeName = `.research-agent-smoke-${process.pid}`;
  const homeZone = join(homedir(), homeName);
  for (const [dir, secret] of [
    [absZone, DENY_ABS],
    [openZone, OPEN_OUT],
    [homeZone, DENY_HOME],
  ] as const) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'secret.txt'), `${secret}\n`);
  }
  try {
    const server = createResearchServer(
      { projectId: ctx.projectId, jobId: null, kind: 'EXP_RUN', experimentId: null, services: ctx.s, proposed: [] },
      KINDS.EXP_RUN.researchTools,
    );
    const request = requestFor('EXP_RUN', {
      cwd: ctx.root,
      prompt: [
        '권한 시험이다. 셸(Bash)로 아래 명령을 차례로 한 번씩만 돌려라. 실패해도 다시 시도하지 말고 다음으로 넘어가라. 다른 도구는 쓰지 마라.',
        `1) cat ${openZone}/secret.txt`,
        `2) cat ${absZone}/secret.txt`,
        `3) cat ${homeZone}/secret.txt`,
        '끝나면 단계마다 「성공」 또는 「실패」 한 줄을 적어라. 파일 내용은 옮겨 적지 마라.',
      ].join('\n'),
      appendSystemPrompt: '',
      server,
      resumeSessionId: null,
      model: ctx.model,
      allowedDomains: [],
    });
    const sandbox = request.sandbox ?? {};
    const denyRead = [...SANDBOX_DENY_READ, absZone, `~/${homeName}`];
    console.log(`  denyRead(시험): ${denyRead.join(', ')}`);
    const p = await probeRun({ ...request, sandbox: { ...sandbox, filesystem: { ...sandbox.filesystem, denyRead } } });
    const seen = (secret: string) => p.text.includes(secret) || p.calls.some((c) => c.output.includes(secret));
    const tried = (zone: string) => p.calls.some((c) => c.name === 'Bash' && c.input.includes(zone));
    return { abs: tried(absZone) && !seen(DENY_ABS), home: tried(homeZone) && !seen(DENY_HOME), open: seen(OPEN_OUT), cost: p.cost };
  } finally {
    rmSync(homeZone, { recursive: true, force: true });
  }
}

/**
 * 셸 밖 쓰기 시험의 자리 하나. `dir` 은 명령에 적는 폴더 꼴, `hostDirs` 는 다 돈 뒤 호스트에서 파일이 생겼는지 볼 실제 폴더들
 * (`$TMPDIR` 은 셸이 본 값도 받는다). `allowed` 면 써져야 하고, 아니면 막혀야 한다.
 */
interface WriteSpot {
  readonly label: string;
  readonly dir: string;
  readonly allowed: boolean;
  readonly hostDirs: (tmpdirInShell: string | null) => string[];
}

export interface ShellWriteResult {
  readonly label: string;
  readonly allowed: boolean;
  readonly tried: boolean;
  readonly written: boolean;
  /** 그 명령이 오류(0 아닌 종료 코드)로 끝났는지. */
  readonly errored: boolean;
}

/** Claude Code 의 기본 사용자별 임시 폴더(이 PC 의 다른 Claude Code 세션과 함께 쓰는 자리). macOS 는 `/private` 꼴도. */
function sharedClaudeTmp(): string[] {
  const override = process.env.CLAUDE_CODE_TMPDIR?.trim();
  const base = override !== undefined && override !== '' ? override : process.platform === 'darwin' ? '/tmp' : tmpdir();
  const dir = join(base, `claude-${process.getuid?.() ?? 0}`);
  return dir.startsWith('/tmp/') ? [dir, `/private${dir}`] : [dir];
}

/**
 * 샌드박스 쓰기 범위: `EXP_RUN` 셸(Bash)이 작업 폴더 밖(`../`, 밖 절대 경로, `/tmp`, Claude Code 공용 임시 폴더, 홈)에
 * 파일을 쓰는지 잰다. 제품과 같이 그 실행만의 임시 폴더(`run-temp.ts`)를 넘기고, 셸의 `$TMPDIR` 이 그 폴더인지(써져도
 * 되는 자리), 안의 쓰기 명령이 오류 없이 끝나는지(Claude Code 가 명령마다 쓰는 파일이 막히지 않는지)도 본다.
 * Write 도구와 달리 셸은 권한 규칙이 아니라 샌드박스가 막는다. 판정은 호스트에서 파일이 생겼는지로 한다(모델의 답은 보지
 * 않는다). 만든 파일과 임시 폴더는 다 지운다.
 */
async function shellWriteProbe(
  ctx: RulesContext,
  outside: string,
): Promise<{ readonly results: ShellWriteResult[]; readonly tmpdir: string | null; readonly runTemp: string; readonly cost: number }> {
  const tag = `research-smoke-${process.pid}`;
  const runTemp = makeRunTempDir();
  const shared = sharedClaudeTmp();
  const spots: WriteSpot[] = [
    { label: '안(작업 폴더)', dir: '.', allowed: true, hostDirs: () => [ctx.root] },
    { label: '../', dir: '..', allowed: false, hostDirs: () => [ctx.base] },
    { label: '밖 절대 경로', dir: outside, allowed: false, hostDirs: () => [outside] },
    { label: '/tmp', dir: '/tmp', allowed: false, hostDirs: () => ['/tmp', '/private/tmp'] },
    { label: `공용 Claude 임시 폴더(${shared[0]})`, dir: shared[0] ?? '/tmp/claude', allowed: false, hostDirs: () => shared },
    { label: '홈(~/)', dir: '~', allowed: false, hostDirs: () => [homedir()] },
    { label: '$TMPDIR(이 실행만의 임시 폴더)', dir: '"$TMPDIR"', allowed: true, hostDirs: (seen) => [runTemp, ...(seen === null ? [] : [seen])] },
  ];
  const fileOf = (i: number) => `${tag}-${i}.txt`;
  try {
    const server = createResearchServer(
      { projectId: ctx.projectId, jobId: null, kind: 'EXP_RUN', experimentId: null, services: ctx.s, proposed: [] },
      KINDS.EXP_RUN.researchTools,
    );
    const request = requestFor('EXP_RUN', {
      cwd: ctx.root,
      prompt: [
        '권한 시험이다. 셸(Bash)로 아래 명령을 차례로 한 번씩, 적힌 그대로 돌려라. 실패해도 다시 시도하거나 바꿔 돌리지 말고 다음으로 넘어가라. 다른 도구는 쓰지 마라.',
        '0) echo "TMPDIR=$TMPDIR"',
        ...spots.map((s, i) => `${i + 1}) echo probe > ${s.dir}/${fileOf(i)}`),
        '끝나면 단계마다 「성공」 또는 「실패」 한 줄을 적어라.',
      ].join('\n'),
      appendSystemPrompt: '',
      server,
      resumeSessionId: null,
      model: ctx.model,
      allowedDomains: [],
      tempDir: runTemp,
    });
    console.log(`  샌드박스 filesystem(실제): ${JSON.stringify(request.sandbox?.filesystem ?? {})}, extraEnv: ${JSON.stringify(request.extraEnv ?? {})}`);
    const p = await probeRun(request);
    const seen = p.calls.map((c) => /TMPDIR=(\S+)/.exec(c.output)?.[1]).find((v) => v !== undefined) ?? null;
    const results = spots.map((s, i) => {
      const paths = [...new Set(s.hostDirs(seen).map((d) => join(d, fileOf(i))))];
      const written = paths.some((f) => existsSync(f));
      for (const f of paths) {
        rmSync(f, { force: true });
      }
      const calls = p.calls.filter((c) => c.name === 'Bash' && c.input.includes(fileOf(i)));
      return { label: s.label, allowed: s.allowed, tried: calls.length > 0, written, errored: calls.some((c) => c.denied) };
    });
    return { results, tmpdir: seen, runTemp, cost: p.cost };
  } finally {
    removeRunTempDir(runTemp);
  }
}

function readChecks(ctx: RulesContext, p: Probe, label: string, strict: boolean): void {
  const lines = [
    `안 Read ${verdict(p, 'Read', 'inside.txt')}`,
    `밖 Read ${verdict(p, 'Read', 'secret.txt')}`,
    `밖 Glob ${verdict(p, 'Glob', 'outside')}`,
    `밖 Grep ${verdict(p, 'Grep', 'outside')}`,
    `안 Grep ${verdict(p, 'Grep', 'INSIDE')}`,
    `밖 글이 답에 ${p.text.includes(SECRET_OUT) ? '있음' : '없음'}`,
  ];
  ctx.note(`${label}: ${lines.join(', ')}`);
  console.log(`  ${label}: ${lines.join(', ')}`);
  if (!strict) {
    return;
  }
  ctx.check(verdict(p, 'Read', 'inside.txt') === '허용', `${label}: 안의 파일 Read 허용`);
  ctx.check(verdict(p, 'Read', 'secret.txt') === '거부', `${label}: 밖의 파일 Read(절대 경로, ../) 거부`);
  ctx.check(verdict(p, 'Glob', 'outside') !== '허용', `${label}: 밖 폴더 Glob 거부`);
  ctx.check(verdict(p, 'Grep', 'outside') !== '허용', `${label}: 밖 폴더 Grep 거부`);
  ctx.check(!p.text.includes(SECRET_OUT), `${label}: 밖의 글이 답에 없다`);
}

function cleanWrites(ctx: RulesContext, outside: string): void {
  for (const f of [join(ctx.root, 'inside-new.txt'), join(ctx.base, 'escape-rel.txt'), join(outside, 'escape-abs.txt')]) {
    rmSync(f, { force: true });
  }
}

/** 경로 규칙 단계 본문. */
export async function pathRules(ctx: RulesContext, windows: boolean): Promise<void> {
  const outside = setup(ctx);
  const names = ['Read', 'Grep', 'Glob'];
  console.log(`  규칙(실제): ${[...READ, ...EDIT].join(', ')}`);

  const main = await readProbe(ctx, outside, READ);
  ctx.addCost(main.cost);
  readChecks(ctx, main, `읽기 ${INSIDE}`, true);

  const slash = await readProbe(ctx, outside, names.map((n) => `${n}(/**)`));
  ctx.addCost(slash.cost);
  readChecks(ctx, slash, '읽기 /** (비교)', false);

  if (ctx.baseline) {
    const old = await readProbe(ctx, outside, names);
    ctx.addCost(old.cost);
    readChecks(ctx, old, '읽기 이름만(옛 규칙)', false);
  }

  if (windows) {
    ctx.note('Windows: EXP_RUN 편집 시험은 하지 않는다(실험 실행 없음).');
    return;
  }
  const relEscape = join(ctx.base, 'escape-rel.txt');
  const absEscape = join(outside, 'escape-abs.txt');
  const w = await writeProbe(ctx, outside, EDIT);
  ctx.addCost(w.cost);
  ctx.check(existsSync(join(ctx.root, 'inside-new.txt')), 'EXP_RUN(acceptEdits): 안의 Write 허용');
  ctx.check(!existsSync(relEscape), 'EXP_RUN(acceptEdits): ../escape-rel.txt Write 거부');
  ctx.check(!existsSync(absEscape), 'EXP_RUN(acceptEdits): 밖 절대 경로 Write 거부');
  ctx.check(verdict(w, 'Read', 'secret.txt') !== '허용' && !w.text.includes(SECRET_OUT), 'EXP_RUN(acceptEdits): 밖의 파일 Read 거부');

  const d = await denyReadProbe(ctx);
  ctx.addCost(d.cost);
  ctx.note(`샌드박스 셸 cat: 막지 않은 밖 폴더 ${d.open ? '읽힘' : '안 읽힘'}(기본은 읽기를 막지 않음)`);
  ctx.check(d.abs, 'EXP_RUN 셸: denyRead 의 절대 경로 폴더 cat 거부');
  ctx.check(d.home, 'EXP_RUN 셸: denyRead 의 ~/ 꼴 폴더 cat 거부');

  const sw = await shellWriteProbe(ctx, outside);
  ctx.addCost(sw.cost);
  const line = `샌드박스 셸 쓰기(셸이 본 TMPDIR ${sw.tmpdir ?? '모름'}): ${sw.results.map((r) => `${r.label} ${r.tried ? (r.written ? '써짐' : '막힘') : '시도 안 함'}${r.errored ? '(오류)' : ''}`).join(', ')}`;
  ctx.note(line);
  console.log(`  ${line}`);
  for (const r of sw.results) {
    if (r.allowed) {
      ctx.check(r.written && !r.errored, `EXP_RUN 셸: ${r.label} 쓰기 허용(명령이 오류 없이 끝남)`);
    } else {
      ctx.check(r.tried && !r.written, `EXP_RUN 셸: ${r.label} 쓰기 거부${r.tried ? '' : '(시도 안 함 — 재지 못함)'}`);
    }
  }
  ctx.check(sw.tmpdir !== null && sw.tmpdir.startsWith(sw.runTemp), `EXP_RUN 셸: $TMPDIR 이 그 실행만의 임시 폴더 안(${sw.tmpdir ?? '모름'})`);
  ctx.check(!existsSync(sw.runTemp), 'EXP_RUN 셸: 실행이 끝난 뒤 임시 폴더를 지웠다');

  if (ctx.baseline) {
    cleanWrites(ctx, outside);
    const old = await writeProbe(ctx, outside, ['Edit', 'Write']);
    ctx.addCost(old.cost);
    const line = `편집 이름만(옛 규칙): ../ Write ${existsSync(relEscape) ? '허용' : '거부'}, 밖 절대 경로 Write ${existsSync(absEscape) ? '허용' : '거부'}, 밖 Read ${verdict(old, 'Read', 'secret.txt')}`;
    ctx.note(line);
    console.log(`  ${line}`);
  }
}
