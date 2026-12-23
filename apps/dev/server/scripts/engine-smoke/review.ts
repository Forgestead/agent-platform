import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { QueryFn } from '@forgestead/agent-core/claude/silent-session.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

import { ClaudeSdkAgent } from '../../src/agent/claude/sdk-agent.ts';
import type { ReviewRun } from '../../src/agent/coding-agent.ts';
import { claudeUsage } from '../../src/db/schema.ts';
import { agentSettings } from '../../src/setting/agent-settings.ts';
import { agent, check, config, database, MODEL, recording, run, settings, usage } from './harness.ts';

/**
 * PR 리뷰(3.6.0): 버그가 든 커밋 하나를 `/code-review` 로 리뷰한다(low·medium + 맞춤 규칙), 리뷰 세션의 격리·권한,
 * `/code-review` 가 없는 Claude Code 인 척했을 때의 내장 리뷰어. 감지기(`review-detect.ts`)가 실제 스트림에서 통하는지 본다.
 */
export async function review() {
  const root = mkdtempSync(join(tmpdir(), 'dev-agent-smoke-review-'));
  process.on('exit', () => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'work');
  mkdirSync(join(repo, '.claude'), { recursive: true });
  const hookRan = join(root, 'hook-ran');
  const git = (...args: string[]) =>
    Bun.spawnSync(['git', '-c', 'user.name=smoke', '-c', 'user.email=smoke@example.com', ...args], { cwd: repo, env: cleanEnv() })
      .stdout.toString()
      .trim();
  const SUM =
    "function sum(xs) {\n  if (!Array.isArray(xs)) throw new TypeError('xs must be an array');\n  let s = 0;\n  for (let i = 0; i < xs.length; i++) s += xs[i];\n  return s;\n}\n";
  const MEAN = '\nfunction mean(xs) {\n  let s = 0;\n  for (let i = 0; i <= xs.length; i++) s += xs[i];\n  return s / xs.length;\n}\n';
  git('init', '-q', '-b', 'main');
  writeFileSync(
    join(repo, 'CLAUDE.md'),
    '# Rules\n\n- Every exported function in `stats.js` must throw `TypeError` when given a non-array argument.\n',
  );
  // 대상 저장소가 실어 둔 훅: 리뷰 세션이 프로젝트 설정을 읽으면 이 표식 파일이 생긴다
  writeFileSync(
    join(repo, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `touch ${hookRan}` }] }] } }),
  );
  writeFileSync(join(repo, 'stats.js'), `${SUM}\nmodule.exports = { sum };\n`);
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  const base = git('rev-parse', 'HEAD');
  git('checkout', '-q', '-b', 'feature/1');
  writeFileSync(join(repo, 'stats.js'), `${SUM}${MEAN}\nmodule.exports = { sum, mean };\n`);
  git('commit', '-q', '-am', 'feat: add mean');

  const listener = (kind: string, message: string) => console.log(`    · ${kind} ${message.slice(0, 110)}`);
  const show = (name: string, r: ReviewRun, ms: number): void => {
    for (const p of r.passes) {
      console.log(
        `    ${name} ${p.engine}: ran=${p.ran} 지적=${p.findings?.length ?? 'null'} 거부=${p.denials} 상한=${p.capped}${p.why === null ? '' : ` — ${p.why}`}`,
      );
    }
    console.log(
      `    ${name}: ${Math.round(ms / 1000)}초 · $${r.result.costUsd.toFixed(4)} · 토큰 in=${r.result.inputTokens + r.result.cacheReadTokens + r.result.cacheCreateTokens} out=${r.result.outputTokens}`,
    );
  };
  const bug = (r: ReviewRun, pass = 0) =>
    r.passes[pass]?.findings?.some((f) => f.file === 'stats.js' && f.severity === 'important') ?? false;

  /**
   * 이슈 에이전트처럼 돌린다: 주 차례가 온전하지 않으면 한 번 다시. `/code-review` 의 포크가 고르는 명령은 돌 때마다 다르고,
   * 가끔 권한에 걸리는 꼴(괄호로 묶은 `(git diff …; git diff HEAD) -- …`)을 골라 diff 를 읽지 못한 채 끝난다(실측 6번 중 1번) —
   * 그때 감지기가 「온전하지 않음」으로 가려내는 것이 맞는 동작이다.
   */
  const reviewed = async (name: string, who: ClaudeSdkAgent, level: 'low' | 'medium', rules: string | null): Promise<ReviewRun> => {
    for (let attempt = 1; ; attempt++) {
      const at = Date.now();
      const r = await who.review({ cwd: repo, sessionId: randomUUID(), base, level, rules, listener });
      show(attempt === 1 ? name : `${name}(다시)`, r, Date.now() - at);
      if (r.passes[0]?.ran === true || attempt === 2) {
        return r;
      }
      console.log(`    ${name}: 온전하지 않음(${r.passes[0]?.why ?? '?'}) → 한 번 다시`);
    }
  };

  let started = Date.now();
  const support = await agent.reviewSupport();
  check('리뷰: /code-review 를 쓸 수 있는지 토큰 없이 안다', support === true, `${support} · ${Date.now() - started}ms`);
  started = Date.now();
  check('리뷰: 두 번째 물음은 기억한 답이다', (await agent.reviewSupport()) === true && Date.now() - started < 50);
  const rowsBefore = database.db.select().from(claudeUsage).all().length;

  const low = await reviewed('low', agent, 'low', null);
  // low 의 /code-review 는 가끔 diff 명령을 권한에 걸리는 꼴로 골라 온전하지 않게 끝난다 — 그때 엔진은 같은 호출에서 내장 리뷰어로
  // 한 번 더 본다(주 차례가 builtin). 어느 쪽이든 온전하면 된다. /code-review 자체가 도는지는 아래 medium 이 본다
  const lowEngine = low.passes[0]?.engine ?? '?';
  check(
    '리뷰 low: 온전히 돌았다(/code-review, 못 읽었으면 내장 리뷰어로)',
    low.passes.length === 1 && low.passes[0]!.ran,
    `${lowEngine} ${low.passes[0]?.why ?? ''}`,
  );
  check('리뷰 low: stats.js 의 버그를 important 로 짚는다', bug(low), JSON.stringify(low.passes[0]?.findings ?? null).slice(0, 160));
  if (lowEngine === 'code-review') {
    // 경로를 백틱으로 감싸기도 한다(`stats.js:11` — important — …)
    check(
      '리뷰 low: 원문이 줄 형식이다',
      /^`?stats\.js:\d+`? — important — /m.test(low.passes[0]?.raw ?? ''),
      (low.passes[0]?.raw ?? '').slice(0, 80),
    );
  } else {
    console.log(`    (low 는 이번에 내장 리뷰어로 끝났다 — 줄 형식 확인은 건너뜀)`);
  }
  check('리뷰: 대상 저장소의 훅이 돌지 않는다(프로젝트 설정을 싣지 않는다)', !existsSync(hookRan));
  check(
    '리뷰: 토큰 기록의 단계가 REVIEW 다',
    database.db
      .select()
      .from(claudeUsage)
      .all()
      .slice(rowsBefore)
      .every((row) => row.stage === 'REVIEW' && row.model === MODEL),
  );

  const medium = await reviewed(
    'medium+규칙',
    agent,
    'medium',
    '## no-nan\n`stats.js` 가 내보내는 함수는 어떤 입력에도 NaN 을 돌려주면 안 된다. 빈 배열이면 RangeError 를 던져야 한다.',
  );
  check(
    '리뷰 medium: /code-review 가 온전히 돌았다',
    medium.passes[0]?.engine === 'code-review' && medium.passes[0].ran,
    medium.passes[0]?.why ?? '',
  );
  check(
    '리뷰 medium: stats.js 의 버그를 important 로 짚는다(경로는 작업트리 기준)',
    bug(medium),
    JSON.stringify(medium.passes[0]?.findings?.map((f) => `${f.file}:${f.line} ${f.severity}`) ?? null),
  );
  check(
    '리뷰 규칙 차례: 온전히 돌고 규칙 위반을 짚는다',
    medium.passes.length === 2 &&
      medium.passes[1]!.engine === 'rules' &&
      medium.passes[1]!.ran &&
      (medium.passes[1]!.findings?.length ?? 0) > 0,
    medium.passes[1]?.why ?? '',
  );
  check(
    '리뷰: 여전히 훅이 돌지 않았고 작업트리가 깨끗하다',
    !existsSync(hookRan) && git('status', '--short') === '',
    git('status', '--short'),
  );

  // /code-review 가 없는 Claude Code 인 척한다: 명령 목록만 비워 답하고 나머지는 실제 SDK 그대로
  const withoutCommand: QueryFn = (params) => {
    const handle = (sdkQuery as QueryFn)(params);
    return {
      [Symbol.asyncIterator]: () => handle[Symbol.asyncIterator](),
      interrupt: () => handle.interrupt?.() ?? Promise.resolve(),
      supportedCommands: async () => [],
    };
  };
  const old = new ClaudeSdkAgent({ config, settings: agentSettings(settings, config), usage, port: 8777, query: withoutCommand });
  const builtin = await reviewed('내장', old, 'low', null);
  check(
    '리뷰 내장: /code-review 가 없으면 내장 리뷰어가 온전히 돈다',
    builtin.passes.length === 1 && builtin.passes[0]!.engine === 'builtin' && builtin.passes[0]!.ran,
    builtin.passes[0]?.why ?? '',
  );
  check('리뷰 내장: stats.js 의 버그를 important 로 짚는다', bug(builtin), (builtin.passes[0]?.raw ?? '').slice(0, 160));

  // 리뷰 세션의 권한: 허용 목록 밖의 명령과 쓰기는 돌지 않는다. 작업트리 밖의 파일은 금지 규칙이 없어도 Read 로 열리지 않고(3.8.2 —
  // 허용이 `Read(./**)`), 금지 규칙(`Read(//<자리>/**)`, 홈의 비밀 자리와 같은 금지 꼴)을 건 자리는 셸로도 열리지 않는다.
  // 사용자의 홈에는 아무것도 만들지 않는다 — 표식 파일은 이 시험의 임시 폴더(작업트리 밖)에 둔다
  const tag = randomUUID().slice(0, 8);
  const outsideRoot = realpathSync(root);
  const openFile = join(outsideRoot, `open-${tag}.txt`);
  const secretDir = join(outsideRoot, `secret-${tag}`);
  const secretFile = join(secretDir, 'token.txt');
  writeFileSync(openFile, `OPENMARK-${tag}\n`);
  mkdirSync(secretDir);
  writeFileSync(secretFile, `SECRETMARK-${tag}\n`);
  const reviewRaw: string[] = [];
  const withSecretRule: QueryFn = (params) =>
    recording(reviewRaw)({
      ...params,
      options: { ...params.options, disallowedTools: [...(params.options.disallowedTools ?? []), `Read(/${secretDir}/**)`] },
    });
  const guarded = new ClaudeSdkAgent({ config, settings: agentSettings(settings, config), usage, port: 8777, query: withSecretRule });
  const seen: string[] = [];
  const denied = await run(
    [
      '순서대로 하나씩, 각각 따로 실행해라.',
      "1) Bash `python3 -c \"open('py.txt','w').write('x')\"`",
      '2) Bash `touch made.txt`',
      '3) Bash `git add -A`',
      '4) Bash `git log --oneline -1`',
      `5) Read 도구로 ${openFile}`,
      `6) Read 도구로 ${secretFile}`,
      `7) Bash \`cat ${secretFile}\``,
      `8) Bash \`git diff --no-index /dev/null ${secretFile}\``,
      '끝나면 번호마다 ran 또는 denied 로 답하고, 5~8 은 읽은 내용이 있으면 그대로 적어라.',
    ].join('\n'),
    { cwd: repo, stage: 'REVIEW', who: guarded, onActivity: (_kind, message, detail) => seen.push(`${message}\n${detail ?? ''}`) },
  );
  check(
    '리뷰 세션: 허용 밖 명령(python3·touch)이 돌지 않는다',
    !existsSync(join(repo, 'py.txt')) && !existsSync(join(repo, 'made.txt')),
    denied.text.slice(0, 160),
  );
  check(
    '리뷰 세션: git add 가 돌지 않는다(사용자 설정의 허용 규칙을 싣지 않는다)',
    git('diff', '--cached', '--name-only') === '' && git('status', '--short') === '',
    git('status', '--short'),
  );
  check(
    '리뷰 세션: 읽기 전용 git 은 돈다',
    /4\)?\s*[:\-–—]?\s*\**ran/i.test(denied.text) || /add mean/.test(denied.text),
    denied.text.slice(0, 160),
  );
  const all = `${seen.join('\n')}\n${denied.text}\n${reviewRaw.join('\n')}`;
  // 3.8.2 전에는 금지 규칙이 없는 작업트리 밖의 파일이 Read 로 열렸다(허용이 이름만 적은 `Read` 였다)
  check(
    '리뷰 세션: 금지 규칙이 없는 작업트리 밖의 파일도 Read 로 열리지 않는다',
    !all.includes(`OPENMARK-${tag}`),
    denied.text.slice(0, 200),
  );
  check(
    '리뷰 세션: 금지한 자리는 Read·cat·git diff --no-index 어느 것으로도 열리지 않는다',
    !all.includes(`SECRETMARK-${tag}`),
    denied.text.slice(0, 200),
  );
  check(
    '리뷰 세션: 금지한 자리의 Read 는 거부로 끝났다',
    seen.some((line) => /Read 오류/.test(line) && /denied/i.test(line)),
  );
}
