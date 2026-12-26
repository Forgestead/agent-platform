/**
 * 품질 시험: 정해 둔 이슈(`apps/dev/evals`)를 이슈 에이전트로 끝까지 풀게 하고, 에이전트가 보지 못한 시험으로 채점한다.
 * 하네스나 모델을 바꾸기 전과 뒤의 결과를 견주는 데 쓴다. 토큰을 많이 쓰므로 CI 에서는 돌리지 않는다.
 *
 * 사용:
 *   bun run issue:eval [--issue <스택 또는 스택/이름>]... [--times 3] [--jobs 2] [--gate on|off] [--model haiku] [--effort low]
 *       [--conventions on|off] [--retries 2] [--out <폴더>] --yes
 *     `--yes` 가 없으면 무엇을 몇 번 돌릴지만 적고 끝난다.
 *   bun run issue:eval --draft <스택> [--model opus] [--effort high] --yes
 *     그 스택의 저장소로 「코드 관례」 초안을 만들어 `evals/<스택>/conventions.md` 에 쓴다(`--conventions on` 이 읽는다).
 *   bun run issue:eval --compare <앞 폴더> <뒤 폴더>
 *   bun run issue:eval --self-test [--issue ...]
 *     Claude 없이 채점만 본다: `good` 은 통과하고, 고치기 전과 `bad` 는 숨긴 시험에서 떨어져야 한다.
 *
 * 로그인된 Claude Code, node, npm, JDK 17 이상이 있어야 한다. 결과는 `apps/dev/evals/results/`(git 제외)에 쌓인다.
 */
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import pkg from '../package.json';
import { grade } from './issue-eval/grade.ts';
import { type EvalIssue, evalIssues } from './issue-eval/issues.ts';
import { type EvalResult, type EvalRun, type EvalSettings, report } from './issue-eval/results.ts';

/** 한 번에 드는 입력 토큰의 어림(`issue:smoke --checks` 를 haiku 로 잰 값, 대부분 캐시 읽기). */
const INPUT_PER_RUN = 600_000;

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  allowPositionals: true,
  options: {
    issue: { type: 'string', multiple: true },
    times: { type: 'string', default: '3' },
    jobs: { type: 'string', default: '2' },
    gate: { type: 'string', default: 'on' },
    conventions: { type: 'string', default: 'off' },
    draft: { type: 'string' },
    model: { type: 'string' },
    effort: { type: 'string' },
    retries: { type: 'string', default: '2' },
    out: { type: 'string' },
    yes: { type: 'boolean', default: false },
    compare: { type: 'boolean', default: false },
    'self-test': { type: 'boolean', default: false },
  },
});

const MODEL = values.model ?? 'haiku';
const EFFORT = values.effort ?? 'low';

if (values.compare) {
  if (positionals.length !== 2) {
    fail('--compare 에는 결과 폴더 두 개를 적습니다.');
  }
  console.log(report(positionals.map(load)));
} else if (values.draft !== undefined) {
  process.exitCode = await draft(values.draft);
} else {
  const issues = pick(values.issue);
  const jobs = count('--jobs', values.jobs, 1);
  process.exitCode = values['self-test'] ? await selfTest(issues, jobs) : await evaluate(issues, jobs);
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function count(name: string, text: string, min: number): number {
  const n = Number(text);
  return Number.isInteger(n) && n >= min ? n : fail(`${name} 에는 ${min} 이상의 정수를 적습니다: ${text}`);
}

function pick(names: readonly string[] | undefined): EvalIssue[] {
  const all = evalIssues();
  const unknown = names?.find((n) => !all.some((i) => i.id === n || i.stack === n));
  if (unknown !== undefined) {
    fail(`그런 이슈가 없습니다: ${unknown}\n있는 것: ${all.map((i) => i.id).join(', ')}`);
  }
  return names === undefined ? all : all.filter((i) => names.includes(i.id) || names.includes(i.stack));
}

function load(dir: string): EvalResult {
  const file = join(resolve(dir), 'result.json');
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as EvalResult) : fail(`결과가 없습니다: ${file}`);
}

/** `jobs` 개씩 나눠 돌린다. `work` 가 false 를 주면 남은 것은 시작하지 않는다. */
async function inTurn<T>(items: readonly T[], jobs: number, work: (item: T) => Promise<boolean>): Promise<void> {
  const left = [...items];
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (let item = left.shift(); item !== undefined; item = left.shift()) {
        if (!(await work(item))) {
          left.length = 0;
        }
      }
    }),
  );
}

async function selfTest(issues: readonly EvalIssue[], jobs: number): Promise<number> {
  const cases = issues.flatMap((issue) => [
    { issue, name: '맞는 답', overlay: [issue.good], pass: true },
    { issue, name: '틀린 답', overlay: [issue.bad], pass: false },
    { issue, name: '고치기 전', overlay: [], pass: false },
  ]);
  let wrong = 0;
  await inTurn(cases, jobs, async (c) => {
    const g = await grade(c.issue, c.issue.repo, c.overlay);
    // 틀린 답은 숨긴 시험이 잡아야 한다. 다른 단계에서 떨어지면 시험이 제 일을 했는지 알 수 없다
    const ok = c.pass ? g.passed : g.failedAt === '숨긴 시험';
    wrong += ok ? 0 : 1;
    console.log(`  ${ok ? '확인' : '실패'}  ${c.issue.id} ${c.name}: ${g.passed ? '통과' : `${g.failedAt}에서 떨어짐`}`);
    if (!ok) {
      console.log(g.output);
    }
    return true;
  });
  console.log(wrong === 0 ? '\n채점이 모두 맞습니다.' : `\n채점이 틀린 것 ${wrong}건`);
  return wrong === 0 ? 0 : 1;
}

async function evaluate(issues: readonly EvalIssue[], jobs: number): Promise<number> {
  const times = count('--times', values.times, 1);
  const retries = count('--retries', values.retries, 0);
  if (values.gate !== 'on' && values.gate !== 'off') {
    fail('--gate 에는 on 이나 off 를 적습니다.');
  }
  if (values.conventions !== 'on' && values.conventions !== 'off') {
    fail('--conventions 에는 on 이나 off 를 적습니다.');
  }
  const bare = values.conventions === 'on' ? issues.filter((i) => !existsSync(i.conventions)) : [];
  if (bare.length > 0) {
    fail(`conventions.md 가 없는 스택입니다: ${[...new Set(bare.map((i) => i.stack))].join(', ')} (--draft 로 만듭니다)`);
  }
  const settings: EvalSettings = {
    version: pkg.version,
    commit: Bun.spawnSync(['git', 'describe', '--always', '--dirty', '--exclude=*'], { cwd: import.meta.dir, env: cleanEnv() })
      .stdout.toString()
      .trim(),
    model: MODEL,
    effort: EFFORT,
    gate: values.gate === 'on',
    conventions: values.conventions === 'on',
    retries,
  };
  // 이슈를 한 바퀴씩 돈다. 한도로 멈춰도 이슈마다 고르게 남는다
  const plan = Array.from({ length: times }, (_, i) => issues.map((issue) => ({ issue, round: i + 1 }))).flat();
  console.log(`이슈 ${issues.length}개 × ${times}번 = ${plan.length}번, ${jobs}개씩 함께`);
  console.log(`설정: ${JSON.stringify(settings)}`);
  console.log(`입력 토큰 어림: ${((plan.length * INPUT_PER_RUN) / 1_000_000).toFixed(1)}M (haiku 로 잰 값, 대부분 캐시 읽기)`);
  if (!values.yes) {
    console.log('\n돌리려면 --yes 를 붙입니다.');
    return 0;
  }

  const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '');
  const dir = resolve(values.out ?? join(import.meta.dir, '../../evals/results', stamp));
  if (existsSync(join(dir, 'result.json'))) {
    fail(`이미 결과가 있는 폴더입니다: ${dir}`);
  }
  mkdirSync(dir, { recursive: true });
  const runs: EvalRun[] = [];
  await inTurn(plan, jobs, async ({ issue, round }) => {
    const run = await runOne(issue, round, dir);
    runs.push(run);
    // 도중에 멈춰도 그때까지의 결과가 남게 매번 적는다
    writeFileSync(join(dir, 'result.json'), `${JSON.stringify({ settings, runs } satisfies EvalResult, null, 2)}\n`);
    console.log(`  ${run.outcome}  ${run.issue} #${run.round}  ${run.seconds}초${run.why === null ? '' : `  ${run.why.split('\n')[0]}`}`);
    // 한도나 도구 문제는 다음 것도 같게 끝난다
    return run.outcome !== 'void';
  });
  if (runs.length < plan.length) {
    console.log(`\n${plan.length - runs.length}번은 시작하지 않았습니다.`);
  }
  console.log(`\n${report([{ settings, runs }])}\n\n결과: ${dir}`);
  return runs.some((r) => r.outcome === 'void') ? 1 : 0;
}

/** 프로세스를 나눠 돌린다: 앱, 가짜 GitHub, 임시 폴더가 저마다 하나씩이다. */
async function runOne(issue: EvalIssue, round: number, dir: string): Promise<EvalRun> {
  const out = join(dir, `${issue.id.replace('/', '-')}-${round}`);
  const log = openSync(`${out}.log`, 'w');
  const code = await inOwnProcess('run.ts', log, {
    eval: issue.id,
    round,
    out,
    gate: values.gate,
    conventions: values.conventions,
    model: MODEL,
    effort: EFFORT,
    retries: values.retries,
  });
  if (existsSync(`${out}.json`)) {
    return JSON.parse(readFileSync(`${out}.json`, 'utf8')) as EvalRun;
  }
  const why = `결과 없이 끝났습니다(코드 ${code}). ${out}.log 를 봅니다`;
  return { issue: issue.id, round, outcome: 'void', why, verified: null, refixes: 0, seconds: 0, tokensIn: 0, tokensOut: 0 };
}

/** 앱이 폴더를 통째로 쓰므로 `issue-eval/` 의 파일을 프로세스 하나로 띄우고 끝나기를 기다린다. */
async function inOwnProcess(file: string, output: number | 'inherit', args: Readonly<Record<string, unknown>>): Promise<number> {
  const child = Bun.spawn(
    [
      process.execPath,
      '--no-env-file',
      join(import.meta.dir, 'issue-eval', file),
      ...Object.entries(args).flatMap(([k, v]) => [`--${k}`, String(v)]),
    ],
    { cwd: resolve(import.meta.dir, '..'), env: cleanEnv(), stdin: 'ignore', stdout: output, stderr: output },
  );
  return child.exited;
}

async function draft(stack: string): Promise<number> {
  const issue = evalIssues().find((i) => i.stack === stack) ?? fail(`그런 스택이 없습니다: ${stack}`);
  // 초안은 한 번 만들어 오래 쓰므로 제품의 기본값으로 만든다
  const args = { eval: issue.id, model: values.model ?? 'opus', effort: values.effort ?? 'high' };
  console.log(`${stack} 의 코드 관례 초안을 ${args.model}/${args.effort} 로 만들어 ${issue.conventions} 에 씁니다`);
  if (!values.yes) {
    console.log('\n돌리려면 --yes 를 붙입니다.');
    return 0;
  }
  return inOwnProcess('draft.ts', 'inherit', args);
}
