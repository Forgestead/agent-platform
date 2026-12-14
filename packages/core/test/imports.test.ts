import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** 가져오기 경계를 지키는지 소스 글로 본다. 경로 이름은 `/` 로 맞춘다(Windows 에서도 같게). */
const SRC = join(import.meta.dir, '..', 'src');

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  );
}

function srcPath(file: string): string {
  return relative(SRC, file).split('\\').join('/');
}

/** 파일이 가져오는 모듈 이름 모두: `import … from`, `export … from`, `import '…'`, `import('…')`. */
function specifiersOf(text: string): string[] {
  const found: string[] = [];
  for (const pattern of [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g]) {
    for (const match of text.matchAll(pattern)) {
      found.push(match[1]!);
    }
  }
  return found;
}

describe('MCP SDK', () => {
  const MCP = '@modelcontextprotocol/sdk';

  test('peer 이지만 선택이다(쓰는 곳은 가짜 SDK 하나)', () => {
    const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as {
      peerDependencies: Record<string, string>;
      peerDependenciesMeta?: Record<string, { optional?: boolean }>;
    };
    expect(pkg.peerDependencies[MCP]).toBeDefined();
    expect(pkg.peerDependenciesMeta?.[MCP]?.optional).toBe(true);
  });

  test('src/testing/ 밖에서 가져오지 않는다(선택 peer 라 제품에 없을 수 있다)', () => {
    const users = filesUnder(SRC)
      .filter((file) => specifiersOf(readFileSync(file, 'utf8')).some((s) => s === MCP || s.startsWith(`${MCP}/`)))
      .map(srcPath);
    expect(users.length).toBeGreaterThan(0);
    expect(users.filter((path) => !path.startsWith('testing/'))).toEqual([]);
  });

  test('모듈 이름을 찾는 식이 세 꼴을 모두 잡는다', () => {
    const text = [
      "import { a } from './a.ts';",
      "export type { B } from '../b.ts';",
      "import 'side-effect';",
      "const c = await import('./c.ts');",
      'import type {\n  D,\n} from "d";',
    ].join('\n');
    expect(specifiersOf(text).sort()).toEqual(['../b.ts', './a.ts', './c.ts', 'd', 'side-effect']);
  });
});
