import { describe, expect, test } from 'bun:test';

import { specifiers, undeclared, violations } from './check-boundaries.ts';
import { plan } from './ci-plan.ts';

const names = (files: string[] | null, main = false, privateRepo = false): string[] =>
  plan(files, { main, privateRepo }).jobs.map((j) => `${j.name}:${j.os.split('-')[0]}`);

describe('돌릴 것 정하기', () => {
  test('플랫폼 하나만 바뀌면 그 플랫폼과 함께 띄우는 시험만 Ubuntu 에서 돈다', () => {
    expect(names(['apps/video/server/src/main.ts'])).toEqual(['video:ubuntu', 'together:ubuntu']);
    expect(names(['tests/combinations.test.ts'])).toEqual(['together:ubuntu']);
    expect(plan(['apps/video/web/a.ts'], { main: false, privateRepo: false }).e2e).toBe(false);
    expect(plan(['apps/dev/web/a.ts'], { main: false, privateRepo: false }).e2e).toBe(true);
  });

  test('core 나 루트 파일이 바뀌면 모두 돌고 core 는 세 OS 에서 돈다', () => {
    const all = [
      'core:ubuntu',
      'core:macos',
      'core:windows',
      'contract:ubuntu',
      'ui:ubuntu',
      'platform:ubuntu',
      'dev:ubuntu',
      'research:ubuntu',
      'video:ubuntu',
      'together:ubuntu',
    ];
    expect(names(['packages/core/src/log.ts'])).toEqual(all);
    expect(names(['bun.lock'])).toEqual(all);
    expect(names(null)).toEqual(all);
  });

  test('main 에서는 개발도 세 OS, 비공개 저장소에서는 늘 Ubuntu 만', () => {
    expect(names(['apps/dev/server/a.ts'], true)).toEqual(['dev:ubuntu', 'dev:macos', 'dev:windows', 'together:ubuntu']);
    expect(names(['apps/dev/server/a.ts'], true, true)).toEqual(['dev:ubuntu', 'together:ubuntu']);
  });

  test('문서만 바뀌면 돌지 않는다. 점검이 보는 지침과 틀은 문서가 아니다', () => {
    expect(names(['README.md', 'apps/dev/README.md', 'apps/dev/docs/a/b.png'])).toEqual([]);
    expect(names(['apps/dev/CLAUDE.md'])).toEqual(['dev:ubuntu', 'together:ubuntu']);
    expect(names(['packages/core/src/product/template/CLAUDE.skeleton.md'])).toHaveLength(10);
  });
});

describe('경계 확인', () => {
  const packages = new Map([
    ['@forgestead/agent-core', 'packages/core'],
    ['video-agent-server', 'apps/video'],
  ]);

  test('가져오는 이름을 모두 찾는다', () => {
    const text = `import a from './a.ts';\nimport './b.css';\nexport * from "../c.ts";\nawait import('./d.ts');\n@import './e.css';`;
    expect(specifiers(text)).toEqual(['./a.ts', './b.css', '../c.ts', './d.ts', './e.css']);
  });

  test('자기 폴더와 packages 는 되고 다른 플랫폼은 안 된다', () => {
    const file = 'apps/dev/web/src/a.ts';
    expect(violations(file, `import '../../server/src/api/x.ts'; import '@forgestead/agent-core/log.ts';`, packages)).toEqual([]);
    expect(violations(file, `import '../../../video/web/src/b.ts';`, packages)).toHaveLength(1);
    expect(violations(file, `import 'video-agent-server/src/b.ts';`, packages)).toHaveLength(1);
    expect(violations('packages/core/src/a.ts', `import '../../../apps/dev/server/src/b.ts';`, packages)).toHaveLength(1);
    expect(violations('apps/dev/server/package.json', '{"dependencies":{"video-agent-server":"workspace:*"}}', packages)).toHaveLength(1);
  });

  test('package.json 에 적지 않은 패키지를 찾는다', () => {
    const text = `import { Hono } from 'hono/tiny'; import 'node:fs'; import 'bun:test'; import './a.ts'; import '@api/x.ts'; import { z } from 'zod';`;
    expect(undeclared('apps/dev/web/src/a.ts', text, new Set(['hono']))).toEqual(['apps/dev/web/src/a.ts: zod']);
  });
});
