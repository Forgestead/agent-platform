import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isWindows, shellLine, viaShell } from '@forgestead/agent-core/platform/os.ts';

import { dirOf, listFiles } from './files.ts';

/**
 * 프로젝트의 빌드 파일을 읽어 돌릴 검사를 정한다(명령을 돌리지 않는다).
 *
 * - Maven, Gradle: 시험 코드까지 컴파일, 시험. 래퍼(`mvnw`, `gradlew`)가 있으면 그것을 쓴다.
 * - MyBatis: 매퍼 XML(`mapper-check.ts`).
 * - `package.json`: 잠금 파일로 의존성 설치, 있는 스크립트 중 타입 검사, 린트, 빌드, 시험.
 *
 * 이슈 에이전트는 **수정 전 코드**에서 부른다 — 세션이 고친 파일이 돌릴 명령을 정하지 못하게.
 */

export type CheckKind = 'install' | 'mapper' | 'typecheck' | 'lint' | 'build' | 'test' | 'custom';

export interface CheckStep {
  /** 계획 안에서 겹치지 않는 이름. */
  readonly id: string;
  readonly kind: CheckKind;
  /** 돌릴 폴더(루트 기준, 루트면 빈 글). */
  readonly dir: string;
  /** 사람이 읽는 명령. */
  readonly display: string;
  /** null 이면 플랫폼이 스스로 본다(매퍼). */
  readonly command: readonly string[] | null;
  /** 먼저 끝나야 하는 설치 단계의 `id`. */
  readonly needs: readonly string[];
  /** 설치 단계: 이 파일들의 내용이 그대로면 다시 설치하지 않는다(루트 기준). */
  readonly inputs: readonly string[];
  /** 파일을 고쳐 쓰는 명령(`eslint --fix`). 사용자의 폴더에서는 돌리지 않는다. */
  readonly rewrites: boolean;
}

export interface CheckPlan {
  readonly steps: readonly CheckStep[];
  /** 검사에서 뺀 것과 이유. */
  readonly notes: readonly string[];
}

export const KIND_LABEL: Readonly<Record<CheckKind, string>> = {
  install: '의존성 설치',
  mapper: 'MyBatis 매퍼',
  typecheck: '타입 검사',
  lint: '린트',
  build: '빌드',
  test: '테스트',
  custom: '검사 명령',
};

/** 화면과 보고에 쓰는 이름. */
export function stepName(s: CheckStep): string {
  return `${KIND_LABEL[s.kind]}: ${s.display}${s.dir === '' ? '' : ` (${s.dir})`}`;
}

/** 빌드 파일을 찾는 깊이와 모듈 수 상한. */
const DEPTH = 3;
const MAX_MODULES = 8;

/** 빠른 것부터. */
const ORDER: readonly CheckKind[] = ['install', 'mapper', 'typecheck', 'lint', 'build', 'custom', 'test'];

const BUILD_FILE = /(^|\/)(pom\.xml|(build|settings)\.gradle(\.kts)?|package\.json)$/;

export async function detectChecks(root: string): Promise<CheckPlan> {
  const files = await listFiles(root, DEPTH, (p) => BUILD_FILE.test(p));
  const steps: CheckStep[] = [];
  const notes: string[] = [];

  const maven = topDirs(files.filter((f) => f.endsWith('pom.xml')));
  const gradle = topDirs(files.filter((f) => f.includes('.gradle'))).filter((d) => !maven.includes(d));
  const nodeDirs = files.filter((f) => f.endsWith('package.json')).map(dirOf);
  for (const [what, dirs] of [
    ['Maven', maven],
    ['Gradle', gradle],
    ['package.json', nodeDirs],
  ] as const) {
    if (dirs.length > MAX_MODULES) {
      notes.push(`${what} 폴더 ${dirs.length}개 중 ${MAX_MODULES}개만 검사합니다`);
    }
  }
  for (const dir of maven.slice(0, MAX_MODULES)) {
    const tool = await jvmTool(root, dir, 'mvnw', 'mvnw.cmd', 'mvn');
    steps.push(jvm('build', dir, tool, ['-B', '-q', 'test-compile']), jvm('test', dir, tool, ['-B', '-q', '-fae', 'test']));
  }
  for (const dir of gradle.slice(0, MAX_MODULES)) {
    // 시험에는 `-q` 를 붙이지 않는다 — 실패한 시험의 이름까지 숨긴다
    const tool = await jvmTool(root, dir, 'gradlew', 'gradlew.bat', 'gradle');
    steps.push(
      jvm('build', dir, tool, ['--no-daemon', '-q', 'testClasses']),
      jvm('test', dir, tool, ['--no-daemon', '--console=plain', '--continue', 'test']),
    );
  }
  if (maven.length + gradle.length > 0 && (await hasMapper(root))) {
    steps.push({ ...BLANK, id: 'mapper', kind: 'mapper', display: 'XML 문법, 인터페이스 메서드와 id 짝' });
  }
  for (const dir of nodeDirs.slice(0, MAX_MODULES)) {
    await nodeSteps(root, dir, nodeDirs, steps, notes);
  }
  return { steps: ordered(steps), notes };
}

/** 정해 둔 검사 명령 하나로 바꾼 계획: 설치와 매퍼 검사는 그대로, 나머지 명령 대신 그 명령을 루트에서 돌린다. */
export function withCommand(plan: CheckPlan, command: string): CheckPlan {
  const kept = plan.steps.filter((s) => s.kind === 'install' || s.kind === 'mapper');
  const needs = kept.filter((s) => s.kind === 'install').map((s) => s.id);
  return {
    steps: ordered([...kept, { ...BLANK, id: 'custom', kind: 'custom', display: command, command: shellLine(command), needs }]),
    notes: [],
  };
}

const BLANK = { dir: '', command: null, needs: [], inputs: [], rewrites: false } as const;

function ordered(steps: readonly CheckStep[]): CheckStep[] {
  return [...steps].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** 파일이 있는 폴더 중 위에 다른 후보가 없는 것(여러 모듈 프로젝트는 맨 위에서 한 번만 돌린다). */
function topDirs(files: readonly string[]): string[] {
  const dirs = [...new Set(files.map(dirOf))];
  return dirs.filter((d) => !dirs.some((o) => o !== d && isInside(d, o)));
}

function isInside(dir: string, parent: string): boolean {
  return parent === '' || dir === parent || dir.startsWith(`${parent}/`);
}

interface Tool {
  readonly display: string;
  readonly command: readonly string[];
}

async function jvmTool(root: string, dir: string, unix: string, windows: string, fallback: string): Promise<Tool> {
  if (await Bun.file(join(root, dir, isWindows() ? windows : unix)).exists()) {
    return isWindows() ? { display: windows, command: viaShell(windows) } : { display: `./${unix}`, command: ['sh', unix] };
  }
  return { display: fallback, command: viaShell(fallback) };
}

function jvm(kind: CheckKind, dir: string, tool: Tool, args: readonly string[]): CheckStep {
  return {
    ...BLANK,
    id: `${tool.display}:${kind}:${dir}`,
    kind,
    dir,
    display: `${tool.display} ${args.join(' ')}`,
    command: [...tool.command, ...args],
  };
}

async function hasMapper(root: string): Promise<boolean> {
  for (const f of await listFiles(root, 12, (p) => p.endsWith('.xml') && p.includes('src/'))) {
    if (isMapperXml(await readFile(join(root, f), 'utf8').catch(() => ''))) {
      return true;
    }
  }
  return false;
}

export function isMapperXml(text: string): boolean {
  return /<!DOCTYPE\s+mapper\b|<mapper\s+namespace\s*=/.test(text);
}

// ---------------------------------------------------------------- package.json

interface PackageJson {
  readonly scripts: Readonly<Record<string, string>>;
  readonly deps: ReadonlySet<string>;
  readonly workspaces: boolean;
}

/** 잠금 파일 → 도구와 설치 명령. 앞의 것이 먼저다. */
const LOCKS: readonly { readonly file: string; readonly tool: string; readonly install: readonly string[] }[] = [
  { file: 'pnpm-lock.yaml', tool: 'pnpm', install: ['install', '--frozen-lockfile'] },
  { file: 'yarn.lock', tool: 'yarn', install: ['install', '--frozen-lockfile'] },
  { file: 'bun.lock', tool: 'bun', install: ['install', '--frozen-lockfile'] },
  { file: 'bun.lockb', tool: 'bun', install: ['install', '--frozen-lockfile'] },
  { file: 'package-lock.json', tool: 'npm', install: ['ci', '--no-audit', '--no-fund'] },
  { file: 'npm-shrinkwrap.json', tool: 'npm', install: ['ci', '--no-audit', '--no-fund'] },
];

async function readPackage(root: string, dir: string): Promise<PackageJson | null> {
  try {
    const raw = JSON.parse(await readFile(join(root, dir, 'package.json'), 'utf8')) as Record<string, unknown>;
    const scripts = Object.entries(record(raw.scripts)).filter((e): e is [string, string] => typeof e[1] === 'string');
    return {
      scripts: Object.fromEntries(scripts),
      deps: new Set([...Object.keys(record(raw.dependencies)), ...Object.keys(record(raw.devDependencies))]),
      workspaces: raw.workspaces !== undefined || (await Bun.file(join(root, dir, 'pnpm-workspace.yaml')).exists()),
    };
  } catch {
    return null;
  }
}

function record(v: unknown): Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** 스크립트 이름의 후보(앞의 것이 먼저). 화면을 띄워야 하는 시험(`e2e`)은 돌리지 않는다. */
const SCRIPTS: readonly { readonly kind: CheckKind; readonly names: readonly string[] }[] = [
  { kind: 'typecheck', names: ['typecheck', 'type-check', 'check-types', 'tsc'] },
  { kind: 'lint', names: ['lint'] },
  { kind: 'build', names: ['build'] },
  { kind: 'test', names: ['test', 'test:unit', 'unit'] },
];

async function nodeSteps(root: string, dir: string, all: readonly string[], steps: CheckStep[], notes: string[]): Promise<void> {
  const pkg = await readPackage(root, dir);
  const where = dir === '' ? 'package.json' : `${dir}/package.json`;
  if (pkg === null) {
    notes.push(`${where}을 읽지 못했습니다`);
    return;
  }
  const found: Pick<CheckStep, 'kind' | 'display' | 'command' | 'rewrites'>[] = [];
  const install = await installAt(root, dir, all);
  const run = (tool: string, ...args: string[]) => ({ display: [tool, ...args].join(' '), command: viaShell(tool, ...args) });
  for (const { kind, names } of SCRIPTS) {
    const name = names.find((n) => pkg.scripts[n] !== undefined);
    if (name === undefined) {
      if (kind === 'typecheck' && pkg.deps.has('typescript')) {
        const config = await readFile(join(root, dir, 'tsconfig.json'), 'utf8').catch(() => null);
        // 나눠 둔 설정(references)에 `--noEmit` 을 주면 아무것도 보지 않고 통과한다
        if (config !== null && !config.includes('"references"')) {
          found.push({ kind, ...run('npx', '--no-install', pkg.deps.has('vue-tsc') ? 'vue-tsc' : 'tsc', '--noEmit'), rewrites: false });
        }
      }
      continue;
    }
    const script = pkg.scripts[name]!;
    if (/no test specified/.test(script)) {
      continue;
    }
    if (/--watch(All)?\b(?!=false)|\bng test\b(?!.*--watch=false)/.test(script)) {
      notes.push(`${where}의 ${name}: 끝나지 않는 명령(watch)이라 뺐습니다`);
      continue;
    }
    // Vue CLI 의 lint 는 기본으로 파일을 고친다
    const vueLint = kind === 'lint' && /\bvue-cli-service\s+lint\b/.test(script) && !script.includes('--no-fix');
    const args = vueLint ? ['run', name, ...(install.tool === 'yarn' ? [] : ['--']), '--no-fix'] : ['run', name];
    found.push({ kind, ...run(install.tool, ...args), rewrites: !vueLint && /--(fix|write)\b(?!-)/.test(script) });
  }
  if (found.length === 0) {
    return;
  }
  if (!steps.some((s) => s.id === install.step.id)) {
    steps.push(install.step);
  }
  for (const f of found) {
    steps.push({ ...BLANK, ...f, id: `node:${f.kind}:${dir}`, dir, needs: [install.step.id] });
  }
}

/** 의존성을 설치할 폴더와 명령: 그 폴더의 잠금 파일, 없으면 위쪽 워크스페이스의 잠금 파일. 잠금 파일이 없으면 `npm install`. */
async function installAt(root: string, dir: string, all: readonly string[]): Promise<{ readonly tool: string; readonly step: CheckStep }> {
  const parents = all.filter((d) => d !== dir && isInside(dir, d)).sort((a, b) => b.length - a.length);
  for (const at of [dir, ...parents]) {
    if (at !== dir && (await readPackage(root, at))?.workspaces !== true) {
      continue;
    }
    for (const lock of LOCKS) {
      if (await Bun.file(join(root, at, lock.file)).exists()) {
        const berry = lock.tool === 'yarn' && (await Bun.file(join(root, at, '.yarnrc.yml')).exists());
        return { tool: lock.tool, step: installStep(at, lock.tool, berry ? ['install', '--immutable'] : lock.install, lock.file) };
      }
    }
  }
  return { tool: 'npm', step: installStep(dir, 'npm', ['install', '--no-package-lock', '--no-audit', '--no-fund'], null) };
}

function installStep(dir: string, tool: string, args: readonly string[], lock: string | null): CheckStep {
  const at = (f: string) => (dir === '' ? f : `${dir}/${f}`);
  return {
    ...BLANK,
    id: `install:${dir}`,
    kind: 'install',
    dir,
    display: `${tool} ${args.join(' ')}`,
    command: viaShell(tool, ...args),
    inputs: ['package.json', '.npmrc', ...(lock === null ? [] : [lock])].map(at),
  };
}

// ---------------------------------------------------------------- 검사를 바꾸는 파일

const CONFIG_NAMES =
  /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|pnpm-workspace\.yaml|bun\.lockb?|\.npmrc|\.yarnrc(\.yml)?|pom\.xml|mvnw(\.cmd)?|gradlew(\.bat)?|gradle\.properties|[^/]+\.gradle(\.kts)?|\.?eslint[^/]*|\.prettierrc[^/]*|prettier\.config\.[^/]+|tsconfig[^/]*\.json|jsconfig\.json|(jest|vitest|vite|babel|vue|webpack|rollup|karma)\.(config|conf)\.[^/]+|vitest\.workspace\.[^/]+|\.babelrc[^/]*|\.mocharc[^/]*|bunfig\.toml|checkstyle[^/]*\.xml)$/i;
const CONFIG_DIRS = /(^|\/)(\.mvn|gradle\/wrapper|buildSrc|\.yarn)\//;

/** 검사 명령이나 그 결과를 바꿀 수 있는 파일인가(스크립트, 빌드 파일, 검사 도구의 설정). */
export function changesChecks(path: string): boolean {
  return CONFIG_NAMES.test(path) || CONFIG_DIRS.test(path);
}
