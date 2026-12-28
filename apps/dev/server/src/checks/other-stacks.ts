import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

import { dirOf, listFiles } from './files.ts';
import { type CheckKind, type CheckStep, commandStep, type Finder, inDir, limited, localTool, topDirs } from './step.ts';

/** Go, Rust, Ruby, PHP, .NET 의 검사와, 시험을 찾지 못했을 때 보는 작업 파일(Makefile, justfile, Taskfile). */

export const OTHER_FILE =
  /(^|\/)(go\.mod|Cargo\.toml|Gemfile|composer\.json|[^/]+\.(sln|slnx|csproj|fsproj|vbproj))$|^(GNUmakefile|[Mm]akefile|\.?[Jj]ustfile|[Tt]askfile\.ya?ml)$/;

export async function otherSteps(f: Finder): Promise<void> {
  await goSteps(f);
  rustSteps(f);
  await rubySteps(f);
  await phpSteps(f);
  await dotnetSteps(f);
}

const dirsOf = (f: Finder, name: RegExp): string[] => f.files.filter((p) => name.test(posix.basename(p))).map(dirOf);
const text = (f: Finder, dir: string, file: string): Promise<string> => readFile(join(f.root, dir, file), 'utf8').catch(() => '');
const exists = (f: Finder, dir: string, file: string): Promise<boolean> => Bun.file(join(f.root, dir, file)).exists();

async function anyFile(f: Finder, dir: string, name: RegExp): Promise<boolean> {
  return (await listFiles(join(f.root, dir), 8, (p) => name.test(p))).length > 0;
}

/** 설치 단계와 그것을 기다리는 검사. 사용자의 폴더에서는 설치하지 않는다. */
function push(f: Finder, install: CheckStep | null, checks: readonly CheckStep[]): void {
  if (checks.length === 0) {
    return;
  }
  if (install === null || f.installed) {
    f.steps.push(...checks);
    return;
  }
  f.steps.push(install, ...checks.map((c) => ({ ...c, needs: [install.id] })));
}

async function goSteps(f: Finder): Promise<void> {
  // `./...` 는 아래 폴더의 다른 모듈을 보지 않는다. 모듈마다 돌린다
  const dirs = dirsOf(f, /^go\.mod$/).filter((d) => !/(^|\/)testdata(\/|$)/.test(d));
  for (const dir of limited(dirs, 'Go 모듈', f.notes)) {
    const vendored = await exists(f, dir, 'vendor/modules.txt');
    const install = commandStep('go', 'install', dir, ['go', 'mod', 'download'], {
      inputs: ['go.mod', 'go.sum'].map((n) => inDir(dir, n)),
    });
    const lint = (await configured(f, dir, ['.golangci.yml', '.golangci.yaml', '.golangci.toml', '.golangci.json'])) !== null;
    push(f, vendored ? null : install, [
      // 시험 코드까지 컴파일해 본다. `go build ./...` 는 실행 파일을 폴더에 남길 수 있다
      commandStep('go', 'typecheck', dir, ['go', 'vet', './...']),
      ...(lint ? [commandStep('go', 'lint', dir, ['golangci-lint', 'run'])] : []),
      commandStep('go', 'test', dir, ['go', 'test', './...']),
    ]);
  }
}

function rustSteps(f: Finder): void {
  // 앞뒤 코드를 오가도 다시 다 짓지 않게 결과를 따로 둔다(`git-worktrees.ts` 가 이 폴더를 지우지 않는다)
  const more = f.installed ? {} : { env: { CARGO_TARGET_DIR: '.cargo-target' } };
  for (const dir of limited(topDirs(dirsOf(f, /^Cargo\.toml$/)), 'Rust', f.notes)) {
    push(f, commandStep('cargo', 'install', dir, ['cargo', 'fetch'], { inputs: ['Cargo.toml', 'Cargo.lock'].map((n) => inDir(dir, n)) }), [
      commandStep('cargo', 'build', dir, ['cargo', 'check', '--workspace', '--all-targets'], more),
      commandStep('cargo', 'test', dir, ['cargo', 'test', '--workspace', '--no-fail-fast'], more),
    ]);
  }
}

async function rubySteps(f: Finder): Promise<void> {
  for (const dir of limited(topDirs(dirsOf(f, /^Gemfile$/)), 'Ruby', f.notes)) {
    const gems = `${await text(f, dir, 'Gemfile')}\n${await text(f, dir, 'Gemfile.lock')}`;
    const has = (gem: string): boolean => new RegExp(`(gem\\s*\\(?\\s*["']|^ {4})${gem}\\b`, 'm').test(gems);
    // 받은 gem 을 폴더 안에 둔다(점으로 시작해야 RuboCop 이 보지 않는다). 사용자의 폴더에서는 받아 둔 것을 그대로 쓴다
    const more = f.installed ? {} : { env: { BUNDLE_PATH: '.gems' } };
    const checks: CheckStep[] = [];
    if (has('rubocop')) {
      checks.push(commandStep('ruby', 'lint', dir, ['bundle', 'exec', 'rubocop', '--format', 'emacs'], more));
    }
    if (has('rspec(-core|-rails)?') && (await anyFile(f, dir, /(^|\/)spec\/.*_spec\.rb$/))) {
      checks.push(commandStep('ruby', 'test', dir, ['bundle', 'exec', 'rspec'], more));
    } else if (await anyFile(f, dir, /(^|\/)test\/.*(_test|test_[^/]*)\.rb$/)) {
      if (await exists(f, dir, 'bin/rails')) {
        checks.push(commandStep('ruby', 'test', dir, ['bundle', 'exec', 'rails', 'test'], more));
      } else if (await exists(f, dir, 'Rakefile')) {
        checks.push(commandStep('ruby', 'test', dir, ['bundle', 'exec', 'rake', 'test'], more));
      }
    }
    const inputs = ['Gemfile', 'Gemfile.lock', '.ruby-version'].map((n) => inDir(dir, n));
    push(f, commandStep('ruby', 'install', dir, ['bundle', 'install'], { inputs, ...more }), checks);
  }
}

async function phpSteps(f: Finder): Promise<void> {
  for (const dir of limited(topDirs(dirsOf(f, /^composer\.json$/)), 'PHP', f.notes)) {
    let json: Record<string, unknown> = {};
    try {
      json = Object(JSON.parse(await text(f, dir, 'composer.json'))) as Record<string, unknown>;
    } catch {
      f.notes.push(`${inDir(dir, 'composer.json')}을 읽지 못했습니다`);
      continue;
    }
    const deps = new Set(['require', 'require-dev'].flatMap((k) => Object.keys(Object(json[k]) as object)));
    const scripts = Object(json.scripts) as Record<string, unknown>;
    const bin = (name: string, ...args: string[]): string[] => [localTool(`vendor/bin/${name}`), ...args];
    const checks: CheckStep[] = [];
    if ((deps.has('phpstan/phpstan') || deps.has('larastan/larastan')) && (await configured(f, dir, PHPSTAN)) !== null) {
      checks.push(commandStep('php', 'typecheck', dir, bin('phpstan', 'analyse', '--no-progress', '--error-format=raw')));
    }
    if (deps.has('squizlabs/php_codesniffer') && (await configured(f, dir, PHPCS)) !== null) {
      checks.push(commandStep('php', 'lint', dir, bin('phpcs', '-q', '--report=emacs')));
    }
    if (scripts.test !== undefined) {
      checks.push(commandStep('php', 'test', dir, ['composer', 'run-script', '--timeout=0', 'test']));
    } else if (deps.has('pestphp/pest')) {
      checks.push(commandStep('php', 'test', dir, bin('pest')));
    } else if (deps.has('phpunit/phpunit') && (await anyFile(f, dir, /Test\.php$/))) {
      const config = await configured(f, dir, ['phpunit.xml', 'phpunit.xml.dist', 'phpunit.dist.xml']);
      checks.push(commandStep('php', 'test', dir, bin('phpunit', ...(config === null ? ['tests'] : []))));
    }
    const inputs = ['composer.json', 'composer.lock'].map((n) => inDir(dir, n));
    push(f, commandStep('php', 'install', dir, ['composer', 'install', '--no-interaction', '--no-progress'], { inputs }), checks);
  }
}

const PHPSTAN = ['phpstan.neon', 'phpstan.neon.dist', 'phpstan.dist.neon'];
const PHPCS = ['.phpcs.xml', 'phpcs.xml', '.phpcs.xml.dist', 'phpcs.xml.dist'];

async function configured(f: Finder, dir: string, names: readonly string[]): Promise<string | null> {
  for (const name of names) {
    if (await exists(f, dir, name)) {
      return name;
    }
  }
  return null;
}

/** 실패 줄을 견줄 수 있게 영어로 받고, 명령이 끝난 뒤 빌드 서버를 남기지 않는다. */
const DOTNET_ENV: Readonly<Record<string, string>> = {
  DOTNET_CLI_UI_LANGUAGE: 'en',
  DOTNET_NOLOGO: '1',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  DOTNET_CLI_USE_MSBUILD_SERVER: '0',
  MSBUILDDISABLENODEREUSE: '1',
  UseSharedCompilation: 'false',
};

async function dotnetSteps(f: Finder): Promise<void> {
  const solutions = f.files.filter((p) => /\.slnx?$/.test(p));
  const projects = f.files.filter((p) => /\.(cs|fs|vb)proj$/.test(p));
  const covered = topDirs(solutions.map(dirOf));
  const alone = topDirs(projects.map(dirOf).filter((d) => !covered.some((c) => c === '' || d === c || d.startsWith(`${c}/`))));
  for (const dir of limited([...covered, ...alone], '.NET', f.notes)) {
    const here = [...solutions, ...projects].filter((p) => dirOf(p) === dir).map((p) => posix.basename(p));
    // 폴더에 솔루션이나 프로젝트가 여럿이면 이름을 주어야 한다
    const target = here.length > 1 ? [here[0]!] : [];
    if (here.filter((n) => /\.slnx?$/.test(n)).length > 1) {
      f.notes.push(`${dir === '' ? '루트' : dir}의 솔루션 여러 개 중 ${here[0]!}만 검사합니다`);
    }
    // 의존성은 빌드가 함께 받는다(`obj/` 에 적어 두는데 앞뒤 코드를 오갈 때 지워진다)
    f.steps.push(commandStep('dotnet', 'build', dir, ['dotnet', 'build', ...target], { env: DOTNET_ENV }));
    const below = await listFiles(join(f.root, dir), 8, (p) => /\.(cs|fs|vb)proj$/.test(p));
    for (const p of below) {
      if (/Microsoft\.NET\.Test\.Sdk|<IsTestProject>\s*true|MSTest\.Sdk|TUnit/i.test(await text(f, dir, p))) {
        f.steps.push(commandStep('dotnet', 'test', dir, ['dotnet', 'test', ...target], { env: DOTNET_ENV }));
        break;
      }
    }
  }
}

// ---------------------------------------------------------------- 작업 파일

const RUNNERS: readonly { readonly file: RegExp; readonly tool: string; readonly target: (name: string) => RegExp }[] = [
  { file: /^(GNUmakefile|[Mm]akefile)$/, tool: 'make', target: (n) => new RegExp(`^${n}[ \\t]*::?(?!=).*$`, 'm') },
  { file: /^\.?[Jj]ustfile$/, tool: 'just', target: (n) => new RegExp(`^@?${n}\\b[^:=\\n]*:(?!=).*$`, 'm') },
  { file: /^[Tt]askfile\.ya?ml$/, tool: 'task', target: (n) => new RegExp(`^ {1,4}["']?${n}["']?:.*$`, 'm') },
];

const TARGETS: readonly (readonly [CheckKind, readonly string[]])[] = [
  ['lint', ['lint']],
  ['test', ['test', 'tests', 'check']],
];

/** 다른 파일에서 시험을 찾지 못했을 때만 부른다. 어떤 언어든 사람이 적어 둔 `test`, `lint` 작업을 쓴다. */
export async function taskFileSteps(f: Finder): Promise<void> {
  for (const { file, tool, target } of RUNNERS) {
    const name = f.files.find((p) => file.test(p));
    if (name === undefined) {
      continue;
    }
    const body = (await text(f, '', name)).replaceAll('\r\n', '\n');
    const found = TARGETS.flatMap(([kind, names]) => {
      if (f.steps.some((s) => s.kind === kind)) {
        return [];
      }
      const task = names.find((n) => target(n).test(body));
      return task === undefined ? [] : [{ kind, task, rewrites: /--(fix|write)\b(?!-)/.test(recipe(body, target(task))) }];
    });
    f.steps.push(...found.map(({ kind, task, rewrites }) => commandStep(tool, kind, '', [tool, task], { rewrites })));
    if (found.some((x) => x.kind === 'test')) {
      return;
    }
  }
}

/** 작업 하나의 글: 이름이 적힌 줄부터 그보다 안쪽으로 들여 쓴 줄까지. */
function recipe(body: string, at: RegExp): string {
  const m = at.exec(body)!;
  const [head = '', ...rest] = body.slice(m.index).split('\n');
  const indent = (l: string): number => /^\s*/.exec(l)![0].length;
  const end = rest.findIndex((l) => l.trim() !== '' && indent(l) <= indent(head));
  return [head, ...(end < 0 ? rest : rest.slice(0, end))].join('\n');
}
