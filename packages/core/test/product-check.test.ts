import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { envKeys, errorBodiesWithoutResult } from '../src/product/checks-code.ts';
import { CHECKS, coreInfo, findProductRoot, main, parseArgs, productName, runProductChecks } from '../src/product/product-check.ts';
import { readTemplate } from '../src/product/template.ts';
import { makeProductRepo, TEST_CORE } from './support/product-repo.ts';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function setup(): ReturnType<typeof makeProductRepo> {
  const made = makeProductRepo();
  cleanup = made.cleanup;
  return made;
}

describe('제품 틀 점검', () => {
  test('틀대로 만든 저장소는 모든 검사를 통과한다', () => {
    const { repo } = setup();
    expect(runProductChecks(repo)).toEqual([]);
  });

  test('필수 파일이 없으면 알린다', () => {
    const { repo } = setup();
    const findings = runProductChecks({ ...repo, root: join(repo.root, 'server') });
    expect(findings.some((f) => f.check === 'files' && f.message.includes('CLAUDE.md'))).toBe(true);
  });

  test('claude-md-rules.md 가 틀과 다르면 알린다(줄 끝 CRLF 는 같게 본다)', () => {
    const { repo, write } = setup();
    write('.claude/rules/claude-md-rules.md', readTemplate('claude-md-rules.md').replace(/\n/g, '\r\n'));
    expect(runProductChecks(repo)).toEqual([]);
    write('.claude/rules/claude-md-rules.md', `${readTemplate('claude-md-rules.md')}\n더한 줄\n`);
    expect(runProductChecks(repo).map((f) => f.check)).toEqual(['rules-doc']);
  });

  test('.gitignore 에 틀의 줄이 빠지면 그 줄을 알린다', () => {
    const { repo, write } = setup();
    write('.gitignore', readTemplate('gitignore.txt').replace('.claude/worktrees/\n', ''));
    expect(runProductChecks(repo)).toEqual([{ check: 'gitignore', message: '.gitignore 에 `.claude/worktrees/` 줄이 없습니다' }]);
  });

  test('PR 틀의 절은 구두점을 빼고 비교한다', () => {
    const { repo, write } = setup();
    write('.github/pull_request_template.md', readTemplate('pull_request_template.md').replace('## 주의, 남은 일', '## 주의\u00B7남은 일'));
    expect(runProductChecks(repo)).toEqual([]);
    write('.github/pull_request_template.md', readTemplate('pull_request_template.md').replace('## 관련\n', ''));
    expect(runProductChecks(repo).map((f) => f.check)).toEqual(['pr-template']);
  });

  test('CI 에 핵심 단계가 빠지면 알린다', () => {
    const { repo, write } = setup();
    write('.github/workflows/ci.yml', readTemplate('ci.yml').replace(/\s+- name: 제품 틀 점검\n\s+run: bun run product:check/, ''));
    expect(runProductChecks(repo)).toEqual([{ check: 'ci', message: 'CI 워크플로에 `bun run product:check` 단계가 없습니다' }]);
  });

  test('core 의존은 태그 꼴이고 설치된 판과 같아야 한다', () => {
    const { repo, write } = setup();
    expect(runProductChecks({ ...repo, coreVersion: '0.0.1' }).map((f) => f.message)).toEqual([
      `의존 태그는 v${TEST_CORE} 인데 설치된 core 는 0.0.1 입니다(bun install)`,
    ]);
    write(
      'server/package.json',
      JSON.stringify({ name: 'toy-agent-server', dependencies: { '@forgestead/agent-core': 'github:Forgestead/agent-core#main' } }),
    );
    expect(runProductChecks(repo).filter((f) => f.check === 'core-dep')).toHaveLength(1);
  });

  test('합친 저장소에서는 core 를 workspace:* 로 받고 .github 을 저장소 루트에서 읽는다', () => {
    const { repo } = setup();
    const root = mkdtempSync(join(tmpdir(), 'product-mono-'));
    try {
      const app = join(root, 'apps', 'toy');
      cpSync(repo.root, app, { recursive: true });
      renameSync(join(app, '.github'), join(root, '.github'));
      writeFileSync(join(root, 'package.json'), JSON.stringify({ workspaces: ['apps/*/server'] }));
      const mono = { ...repo, root: app };
      expect(runProductChecks(mono).map((f) => f.check)).toEqual(['core-dep']);
      const pkg = join(app, 'server', 'package.json');
      writeFileSync(pkg, readFileSync(pkg, 'utf8').replace(/github:[^"]+/, 'workspace:*'));
      expect(runProductChecks(mono)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('.bun-version 과 @types/bun 이 core 와 다르면 알린다', () => {
    const { repo, write } = setup();
    write('web/package.json', JSON.stringify({ devDependencies: { '@types/bun': '1.3.0' } }));
    expect(runProductChecks(repo).map((f) => f.message)).toEqual([
      'web/package.json 의 @types/bun 이 1.3.0 입니다(server/.bun-version: 1.3.14)',
    ]);
    expect(runProductChecks({ ...repo, bunVersion: '1.4.0' }).filter((f) => f.check === 'bun-version')).toHaveLength(2);
  });

  test('CLAUDE.md 의 줄 수, 줄 길이, 금지 글자를 본다(표 줄은 길이를 보지 않는다)', () => {
    const { repo, write } = setup();
    write('CLAUDE.md', `# 제목\n\n| ${'가'.repeat(130)} |\n${'나'.repeat(121)}\n방향 \u2192 표시\n`);
    expect(runProductChecks(repo).map((f) => f.message)).toEqual([
      'CLAUDE.md:4 이 121자입니다(표가 아닌 줄은 120자 이하)',
      'CLAUDE.md:5 에 금지 글자(가운데점, 긴 대시, 곡선 따옴표, 화살표)가 있습니다',
    ]);
    write('CLAUDE.md', `# 제목\n${'줄\n'.repeat(199)}`);
    expect(runProductChecks(repo).map((f) => f.message)).toEqual(['CLAUDE.md 가 200줄입니다(200줄 미만)']);
  });

  test('규칙 파일의 금지 글자도 본다', () => {
    const { repo, write } = setup();
    write('.claude/rules/web.md', '# 화면\n\n가\u00B7나\n');
    expect(runProductChecks(repo).map((f) => f.message)).toEqual([
      '.claude/rules/web.md:3 에 금지 글자(가운데점, 긴 대시, 곡선 따옴표, 화살표)가 있습니다',
    ]);
  });

  test('설정 키는 <제품>_AGENT_ 나 공통 키다. 옛 접두어는 따로 받는다', () => {
    const { repo, write } = setup();
    const env = '# OLD_PORT=1\nISSUE_LABEL=x\nTOY_AGENT_MODEL=\nFORGESTEAD_PEERS=\n';
    write('.env.example', env);
    write('server/src/boot/env.template', env);
    expect(runProductChecks(repo).map((f) => f.message)).toEqual([
      '.env.example 의 OLD_PORT 가 TOY_AGENT_* 꼴이 아닙니다',
      '.env.example 의 ISSUE_LABEL 가 TOY_AGENT_* 꼴이 아닙니다',
    ]);
    expect(runProductChecks({ ...repo, allowEnvPrefixes: ['OLD_', 'ISSUE_'] })).toEqual([]);
  });

  test('.env.example 과 env.template 이 다르면 알린다', () => {
    const { repo, write } = setup();
    write('server/src/boot/env.template', '# 다른 글\n');
    expect(runProductChecks(repo).map((f) => f.check)).toEqual(['env-template']);
  });

  test('화면 토큰 값이 틀과 다르거나 빠지면 알린다(제품만의 변수는 괜찮다)', () => {
    const { repo, write } = setup();
    const css = readTemplate('tokens.css').replace('--muted: #646c80;', '--muted: #777;').replace('--r: 14px; ', '');
    write('web/src/styles/ui.css', css);
    expect(runProductChecks(repo).map((f) => f.message)).toEqual([
      'ui.css :root 의 --r 가 없습니다(틀: 14px)',
      'ui.css :root[data-theme="light"] 의 --muted 가 #777 입니다(틀: #646c80)',
    ]);
  });

  test('오류 상태로 보내는 JSON 본문에 result 가 없으면 줄을 알린다', () => {
    const { repo, write } = setup();
    write('server/src/http/bad.ts', "const a = 1;\napp.post('/x', (c) => c.json({ error: '안 됨' }, 400));\n");
    expect(runProductChecks(repo)).toEqual([
      { check: 'error-body', message: "server/src/http/bad.ts:2 의 오류 본문에 result 가 없습니다({ ok: false, result: '이유' })" },
    ]);
  });

  test('--skip 에 든 검사는 돌리지 않는다', () => {
    const { repo, write } = setup();
    write('server/src/boot/env.template', '# 다른 글\n');
    expect(runProductChecks(repo, ['env-template'])).toEqual([]);
  });
});

describe('오류 본문 찾기', () => {
  test('상태 코드가 4xx, 5xx 인 객체 글자만 본다', () => {
    const src = [
      "c.json({ ok: false, result: '이유' }, 400);",
      "c.json({ ok: false, message: '자체 시험' });",
      "c.json<Body>({ error: 'x' } satisfies Body, 404);",
      "json({ ...errorBody('x'), added }, 400);",
      "c.json(errorBody('x'), 500);",
      'c.json({\n  error: e.message,\n}, 503);',
    ].join('\n');
    expect(errorBodiesWithoutResult(src)).toEqual([3, 6]);
  });

  test('.env.example 의 키는 주석으로 둔 줄도 읽는다', () => {
    expect(envKeys('# 설명 글\n#A_B=1\n# C=\nD=x\n  E=1\n')).toEqual(['A_B', 'C', 'D']);
  });
});

describe('명령', () => {
  test('인자를 읽고 모르는 검사 이름은 던진다', () => {
    expect(parseArgs(['--skip', 'tokens,env-prefix', '--allow-env-prefix', 'ISSUE_,MAINTAIN_'])).toEqual({
      skip: ['tokens', 'env-prefix'],
      allowEnvPrefixes: ['ISSUE_', 'MAINTAIN_'],
    });
    expect(() => parseArgs(['--skip', 'nope'])).toThrow('모르는 검사입니다');
    expect(() => parseArgs(['--root'])).toThrow('값이 없습니다');
  });

  test('저장소 루트와 제품 이름을 찾는다', () => {
    const { repo } = setup();
    expect(findProductRoot(join(repo.root, 'server', 'src'))).toBe(repo.root);
    expect(productName(repo.root)).toBe('toy');
  });

  test('문제가 있으면 1, 없으면 0, 인자가 틀리면 2 로 끝난다', () => {
    const { repo, write } = setup();
    const core = coreInfo();
    write(
      'server/package.json',
      JSON.stringify({
        name: 'toy-agent-server',
        dependencies: { '@forgestead/agent-core': `github:Forgestead/agent-core#v${core.version}` },
        devDependencies: { '@types/bun': '1.3.14' },
      }),
    );
    const quiet = { log: console.log, error: console.error };
    console.log = () => {};
    console.error = () => {};
    try {
      expect(main(['--skip', 'bun-version'], join(repo.root, 'server'))).toBe(0);
      write('server/src/boot/env.template', '# 다른 글\n');
      expect(main(['--root', repo.root, '--skip', 'bun-version'])).toBe(1);
      expect(main(['--skip', 'nope'])).toBe(2);
    } finally {
      console.log = quiet.log;
      console.error = quiet.error;
    }
  });

  test('검사 이름은 13개다(README 의 표와 같게 둔다)', () => {
    expect(Object.keys(CHECKS)).toHaveLength(13);
  });
});

describe('틀 파일', () => {
  test('claude-md-rules.md 틀은 core 자신의 규칙 파일과 같다', () => {
    const own = readFileSync(join(import.meta.dir, '..', '.claude', 'rules', 'claude-md-rules.md'), 'utf8').replace(/\r\n/g, '\n');
    expect(readTemplate('claude-md-rules.md')).toBe(own);
  });

  test('CLAUDE.md 뼈대는 규칙 파일의 형식(120자, 금지 글자)을 지킨다', () => {
    const { repo, write } = setup();
    write('CLAUDE.md', readTemplate('CLAUDE.skeleton.md'));
    expect(runProductChecks(repo)).toEqual([]);
  });
});
