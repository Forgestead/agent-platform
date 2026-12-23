/**
 * 플랫폼끼리 코드를 가져다 쓰지 않는지 본다. `apps/<이름>` 은 자기 폴더와 `packages/` 만, `packages/<이름>` 은 자기 폴더와
 * 다른 `packages/` 만 쓴다. 상대 경로와 작업 공간 패키지 이름, `package.json` 의 의존을 모두 본다.
 *
 * 밖에서 받는 패키지는 가까운 `package.json` 에 적은 것만 쓰는지도 본다. 의존을 루트에서 한 번에 받아, 적지 않아도 다른
 * 플랫폼이 받은 것이 잡혀 돌아간다. 그러다 그 플랫폼이 빼면 여기가 깨진다.
 */
import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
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

/** 소스가 쓰는 바깥 패키지 가운데 `declared`(가까운 `package.json` 의 의존)에 없는 것. */
export function undeclared(file: string, text: string, declared: ReadonlySet<string>): string[] {
  const used = specifiers(text).flatMap((s) => {
    const name = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?=\/|$)/.exec(s)?.[0];
    // `@api/…` 는 화면이 자기 서버의 응답 모양을 읽는 경로 별칭이다
    return name === undefined || isBuiltin(s) || name === 'bun' || s.startsWith('bun:') || s.startsWith('@api/') ? [] : [name];
  });
  return [...new Set(used)].filter((name) => !declared.has(name)).map((name) => `${file}: ${name}`);
}

function dependencyNames(text: string): string[] {
  const pkg = JSON.parse(text) as Record<string, Record<string, string> | undefined>;
  return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(pkg[k] ?? {}));
}

const nameOf = (pkg: string): string => (JSON.parse(pkg) as { name?: string }).name ?? '';

/** 파일에서 가장 가까운 `package.json` */
function ownerOf(file: string, files: readonly string[]): string | null {
  for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir)) {
    if (files.includes(`${dir}/package.json`)) {
      return `${dir}/package.json`;
    }
  }
  return null;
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
  const loose = files
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\/(test|template)\//.test(f))
    .flatMap((f) => {
      const owner = ownerOf(f, files);
      return owner === null ? [] : undeclared(f, read(f), new Set([...dependencyNames(read(owner)), nameOf(read(owner))]));
    });
  if (loose.length > 0) {
    console.error(`package.json 에 적지 않고 쓴 패키지 ${loose.length}건. 쓰는 폴더의 package.json 에 적습니다.\n${loose.join('\n')}`);
    process.exit(1);
  }
  console.log(`경계 확인: 파일 ${targets.length}개, 어긋난 곳 없음`);
}
