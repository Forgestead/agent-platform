import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { ProductRepo } from '../../src/product/checks-repo.ts';
import { readTemplate } from '../../src/product/template.ts';

/** 시험용 core 판과 Bun 판(실제 core 의 값과 따로 둔다). */
export const TEST_CORE = '9.8.7';
export const TEST_BUN = '1.3.14';

const ENV = '# 설정\n# TOY_AGENT_PORT=8800\nCLAUDE_EXE_COMMAND=\n';

/** 제품 틀 점검을 모두 통과하는 가짜 제품 저장소(제품 이름 toy)를 임시 폴더에 만든다. */
export function makeProductRepo(): { repo: ProductRepo; write: (path: string, text: string) => void; cleanup: () => void } {
  const root = mkdtempSync(join(tmpdir(), 'product-check-'));
  const write = (path: string, text: string): void => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  write('CLAUDE.md', '# Toy Agent - Claude 작업 가이드\n\n짧은 안내.\n');
  write('README.md', '# Toy\n');
  write('.gitignore', `${readTemplate('gitignore.txt')}\ntoy-agent.db*\n`);
  write('.gitattributes', readTemplate('gitattributes.txt'));
  write('.env.example', ENV);
  write('server/src/boot/env.template', ENV);
  write('.github/pull_request_template.md', readTemplate('pull_request_template.md'));
  write('.github/workflows/ci.yml', readTemplate('ci.yml'));
  write('.claude/rules/claude-md-rules.md', readTemplate('claude-md-rules.md'));
  write(
    'server/package.json',
    JSON.stringify({
      name: 'toy-agent-server',
      dependencies: { '@forgestead/agent-core': `github:Forgestead/agent-core#v${TEST_CORE}` },
      devDependencies: { '@types/bun': TEST_BUN },
    }),
  );
  write('server/.bun-version', `${TEST_BUN}\n`);
  write('web/package.json', JSON.stringify({ devDependencies: { '@types/bun': TEST_BUN } }));
  write('web/src/styles/ui.css', `${readTemplate('tokens.css')}\n:root { --chart: #fff; }\n.app { color: var(--text); }\n`);
  write(
    'server/src/http/app.ts',
    "app.notFound((c) => c.json({ ok: false, result: '없음' }, 404));\napp.get('/x', (c) => c.json({ ok: true, value: 1 }));\n",
  );
  const repo: ProductRepo = { root, product: 'toy', coreVersion: TEST_CORE, bunVersion: TEST_BUN, allowEnvPrefixes: [] };
  return { repo, write, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
