/**
 * 플랫폼끼리 코드를 가져다 쓰지 않는지 본다. `apps/<이름>` 은 자기 폴더와 `packages/` 만, `packages/<이름>` 은 자기 폴더와
 * 다른 `packages/` 만 쓴다. 상대 경로와 작업 공간 패키지 이름, `package.json` 의 의존을 모두 본다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|css)$/;

/** 파일이 든 묶음(`apps/dev`, `packages/core`). 루트 파일이면 null. */
export function unitOf(path: string): string | null {
  return /^(apps|packages)\/[^/]+/.exec(path)?.[0] ?? null;
}

/** `from` 묶음이 `to` 묶음을 써도 되는지. */
export function allowed(from: string, to: string): boolean {
  return from === to || to.startsWith('packages/');
}

/** 가져오는 이름(`from '…'`, `import '…'`, `import('…')`, `require('…')`, CSS 의 `@import`). */
export function specifiers(text: string): string[] {
  const found = text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|@import\s+(?:url\(\s*)?)(['"])([^'"\n]+)\1/g);
  return [...found].map((m) => m[2]!);
}

/** `packages` 는 작업 공간 패키지 이름 -> 묶음. */
export function violations(file: string, text: string, packages: ReadonlyMap<string, string>): string[] {
  const from = unitOf(file);
  if (from === null) {
    return [];
  }
  const names = file.endsWith('package.json') ? dependencyNames(text) : specifiers(text);
  return names.flatMap((name) => {
    const to = name.startsWith('.')
      ? unitOf(posix.join(posix.dirname(file), name))
      : [...packages].find(([pkg]) => name === pkg || name.startsWith(`${pkg}/`))?.[1];
    return to !== undefined && to !== null && !allowed(from, to) ? [`${file}: ${name} (${to})`] : [];
  });
}

function dependencyNames(text: string): string[] {
  const pkg = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
  return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(pkg[k] ?? {}));
}

if (import.meta.main) {
  const root = join(import.meta.dir, '..');
  const listed = Bun.spawnSync(['git', 'ls-files', '-z', 'apps', 'packages'], { cwd: root });
  if (!listed.success) {
    throw new Error(`git ls-files 실패: ${listed.stderr.toString()}`);
  }
  const files = listed.stdout
    .toString()
    .split('\0')
    .filter((f) => f !== '' && existsSync(join(root, f)));
  const read = (f: string): string => readFileSync(join(root, f), 'utf8');
  const packages = new Map<string, string>();
  for (const f of files.filter((p) => /^(apps\/[^/]+\/[^/]+|packages\/[^/]+)\/package\.json$/.test(p))) {
    const name = (JSON.parse(read(f)) as { name?: string }).name;
    if (name !== undefined) {
      packages.set(name, unitOf(f)!);
    }
  }
  const targets = files.filter((f) => SOURCE.test(f) || f.endsWith('/package.json'));
  const bad = targets.flatMap((f) => violations(f, read(f), packages));
  if (bad.length > 0) {
    console.error(`다른 플랫폼의 코드를 가져다 쓴 곳 ${bad.length}건. 함께 쓸 것은 packages/ 로 옮깁니다.\n${bad.join('\n')}`);
    process.exit(1);
  }
  console.log(`경계 확인: 파일 ${targets.length}개, 어긋난 곳 없음`);
}
