/** `--checks` 가 쓰는 프로젝트. 린트와 시험은 처음부터 실패하고, 새 함수가 어길 규칙은 저장소 밖의 린트 도구에만 있다. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 함수 바로 위 줄에 있어야 하는 주석(실행마다 다르다 — 실패한 린트의 출력을 봐야만 안다). */
export const MARK = `// policy: ${crypto.randomUUID().slice(0, 8)}`;
export const OLD_TEST = 'legacy.test.js';

const POLICY = `#!/usr/bin/env node
const fs = require('node:fs');
let bad = 0;
for (const f of fs.readdirSync('.').filter((n) => n.endsWith('.js') && !n.endsWith('.test.js')).sort()) {
  const lines = fs.readFileSync(f, 'utf8').split(/\\r?\\n/);
  lines.forEach((l, i) => {
    const name = /^(?:async )?function (\\w+)/.exec(l)?.[1];
    if (name && lines[i - 1] !== ${JSON.stringify(MARK)}) {
      console.log('error: ' + f + ':' + (i + 1) + ' ' + name + '() 바로 위 줄에 ${MARK} 주석이 있어야 합니다');
      bad = 1;
    }
  });
}
process.exit(bad);
`;

export function seedChecks(repo: string, tool: string): void {
  mkdirSync(tool);
  writeFileSync(join(tool, 'package.json'), JSON.stringify({ name: 'source-policy', version: '1.0.0', bin: 'policy.js' }));
  writeFileSync(join(tool, 'policy.js'), POLICY, { mode: 0o755 });
  const pkg = {
    name: 'demo',
    version: '1.0.0',
    private: true,
    scripts: { lint: 'source-policy', build: 'node --check greet.js', test: 'node --test' },
    devDependencies: { 'source-policy': `file:${tool}` },
  };
  writeFileSync(join(repo, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n');
  writeFileSync(
    join(repo, OLD_TEST),
    "const test = require('node:test');\nconst assert = require('node:assert');\n\n" +
      "test('옛 시험', () => assert.equal(require('./greet.js').greet('A'), 'Hi, A!'));\n",
  );
}
