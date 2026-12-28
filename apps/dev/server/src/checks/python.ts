import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

import { isWindows } from '@forgestead/agent-core/platform/os.ts';

import { dirOf, listFiles } from './files.ts';
import { type CheckKind, type CheckStep, commandStep, type Finder, inDir, isInside, limited } from './step.ts';

/**
 * Python 저장소의 검사. 의존성은 프로젝트 폴더의 `.venv` 에 받고, 명령은 그 환경에서 돈다(`run-steps.ts` 가 PATH 앞에 놓는다).
 *
 * - 설치: `uv.lock`, `poetry.lock`, `pdm.lock`, `Pipfile.lock` 이 있으면 그 도구, 없으면 venv 와 pip.
 * - 검사: 의존성에 적힌 mypy, pyright, ruff, flake8 과 시험(pytest, Django, unittest).
 */

export const PYTHON_FILE = /(^|\/)(pyproject\.toml|setup\.py|setup\.cfg|Pipfile|[^/]*requirements[^/]*\.txt)$/;

/** 개발과 시험에 쓰는 선택 의존성의 이름. */
const DEV_GROUP = /^(dev|develop|development|tests?|testing|lint|linting|typing|types|typecheck|check|ci)$/i;
const DEV_REQUIREMENTS =
  /^(requirements([-_.](dev|develop|development|tests?|testing|lint|ci))?|(dev|tests?|testing)[-_.]requirements)\.txt$/i;
const DEV_REQUIREMENTS_DIR = /^(base|common|main|dev|develop|development|local|tests?|testing|lint|ci)\.txt$/i;

const TEST_NAME = /(^|\/)(test_[^/]*|[^/]*_test|tests)\.py$/;

export async function pythonSteps(f: Finder): Promise<void> {
  const projects = new Map<string, PythonProject>();
  // 위 폴더부터 본다: 프로젝트 안의 것(시험에 쓰는 예제 저장소 등)은 그 프로젝트의 시험이 본다
  const dirs = [...new Set(f.files.filter((p) => PYTHON_FILE.test(p)).map(projectDir))].sort((a, b) => a.length - b.length);
  for (const dir of dirs) {
    // 문서를 만드는 데만 쓰는 의존성은 프로젝트가 아니다
    if (/(^|\/)docs?$/.test(dir) || [...projects.keys()].some((top) => isInside(dir, top))) {
      continue;
    }
    const p = await readProject(f, dir);
    if (p !== null) {
      projects.set(dir, p);
    }
  }
  for (const dir of limited([...projects.keys()].sort(), 'Python', f.notes)) {
    await projectSteps(f, projects.get(dir)!);
  }
}

/** `requirements/dev.txt` 는 그 위 폴더의 것이다. */
function projectDir(path: string): string {
  const dir = dirOf(path);
  return posix.basename(dir) === 'requirements' ? dirOf(dir) : dir;
}

/** Windows 에서도 `cmd /c` 를 거치지 않는다: `pytest>=8` 의 `>` 를 파일로 보내라는 뜻으로 읽는다. 도구가 모두 실행 파일이라 셸이 필요 없다. */
function pythonStep(kind: CheckKind, dir: string, command: readonly string[], more: Parameters<typeof commandStep>[4] = {}): CheckStep {
  return { ...commandStep('python', kind, dir, command, more), command };
}

interface PythonProject {
  readonly dir: string;
  readonly toml: Table;
  /** 폴더 바로 아래와 `requirements/` 의 파일 이름. */
  readonly names: ReadonlySet<string>;
  readonly requirements: readonly string[];
}

async function readProject(f: Finder, dir: string): Promise<PythonProject | null> {
  const at = dir === '' ? f.root : join(f.root, dir);
  const names = new Set(await listFiles(at, 1, (p) => !p.includes('/') || p.startsWith('requirements/')));
  let toml: Table = {};
  if (names.has('pyproject.toml')) {
    try {
      toml = table(Bun.TOML.parse(await readFile(join(at, 'pyproject.toml'), 'utf8')));
    } catch {
      f.notes.push(`${inDir(dir, 'pyproject.toml')}을 읽지 못했습니다`);
    }
  }
  const requirements = [...names].filter((n) =>
    n.startsWith('requirements/') ? DEV_REQUIREMENTS_DIR.test(n.slice('requirements/'.length)) : DEV_REQUIREMENTS.test(n),
  );
  const poetry = table(table(toml.tool).poetry);
  const isProject =
    toml.project !== undefined ||
    poetry.dependencies !== undefined ||
    toml['dependency-groups'] !== undefined ||
    requirements.length > 0 ||
    names.has('setup.py') ||
    names.has('Pipfile') ||
    (names.has('setup.cfg') && /^\[(metadata|options)\]/m.test(await text(join(at, 'setup.cfg'))));
  // 도구 설정만 있는 `pyproject.toml` 은 프로젝트가 아니다. 진짜 프로젝트는 아래 폴더에 있다
  return isProject ? { dir, toml, names, requirements } : null;
}

async function projectSteps(f: Finder, p: PythonProject): Promise<void> {
  const at = p.dir === '' ? f.root : join(f.root, p.dir);
  const plan = await installPlan(f, p, at);
  const tests = await listFiles(at, 8, (path) => TEST_NAME.test(path));
  const tool = table(p.toml.tool);
  const has = (name: string): boolean => plan.packages.has(name);
  const cfg = p.names.has('setup.cfg') ? await text(join(at, 'setup.cfg')) : '';
  const found: { readonly kind: 'typecheck' | 'lint' | 'test'; readonly args: readonly string[] }[] = [];

  if (has('mypy') && (tool.mypy !== undefined || p.names.has('mypy.ini') || p.names.has('.mypy.ini') || /^\[mypy\]/m.test(cfg))) {
    const ini = `${cfg}\n${await text(join(at, 'mypy.ini'))}\n${await text(join(at, '.mypy.ini'))}`;
    const mypy = table(tool.mypy);
    const chosen = ['files', 'packages', 'modules'].some((k) => mypy[k] !== undefined) || /^(files|packages|modules)\s*=/m.test(ini);
    found.push({ kind: 'typecheck', args: ['-m', 'mypy', ...(chosen ? [] : ['.'])] });
  } else if (has('pyright') && (tool.pyright !== undefined || p.names.has('pyrightconfig.json'))) {
    found.push({ kind: 'typecheck', args: ['-m', 'pyright'] });
  }
  if (has('ruff')) {
    // `--no-fix`: 설정의 `fix = true` 가 파일을 고치지 않게
    found.push({ kind: 'lint', args: ['-m', 'ruff', 'check', '--no-fix', '--output-format=concise', '.'] });
  } else if (has('flake8')) {
    found.push({ kind: 'lint', args: ['-m', 'flake8', '--extend-exclude=.venv,venv,env'] });
  }
  if (tests.length > 0) {
    const pytest = has('pytest') || (await usesPytest(at, p, tool, cfg, tests));
    if (pytest) {
      if (!has('pytest')) {
        plan.add('pytest');
      }
      found.push({ kind: 'test', args: ['-m', 'pytest'] });
    } else if (p.names.has('manage.py')) {
      found.push({ kind: 'test', args: ['manage.py', 'test', '--noinput'] });
    } else {
      found.push({ kind: 'test', args: await unittestArgs(at, tests) });
    }
  }
  if (found.length === 0) {
    return;
  }
  const installs = f.installed ? [] : plan.steps();
  f.steps.push(...installs);
  const python = f.installed ? await userPython(at, p) : ['python'];
  const needs = installs.map((s) => s.id);
  f.steps.push(...found.map(({ kind, args }) => pythonStep(kind, p.dir, [...python, ...args], { needs })));
}

/** 의존성에 없어도 pytest 로 도는 시험인가. */
async function usesPytest(at: string, p: PythonProject, tool: Table, cfg: string, tests: readonly string[]): Promise<boolean> {
  if (tool.pytest !== undefined || p.names.has('pytest.ini') || p.names.has('conftest.py') || /^\[tool:pytest\]/m.test(cfg)) {
    return true;
  }
  for (const file of tests.slice(0, 40)) {
    const body = await text(join(at, file));
    // 함수로만 쓴 시험은 unittest 가 찾지 못한다
    if (/^\s*(import|from)\s+pytest\b/m.test(body) || (/^(async )?def test_/m.test(body) && !/\bunittest\b/.test(body))) {
      return true;
    }
  }
  return false;
}

async function unittestArgs(at: string, tests: readonly string[]): Promise<string[]> {
  const base = ['-m', 'unittest', 'discover'];
  const dir = ['tests', 'test'].find((d) => tests.some((t) => t.startsWith(`${d}/`)));
  if (dir === undefined) {
    return base;
  }
  return [...base, '-s', dir, ...((await Bun.file(join(at, dir, '__init__.py')).exists()) ? ['-t', '.'] : [])];
}

/** 사용자의 폴더에서 쓸 Python: 폴더 안의 가상 환경(PATH 앞에 놓인다), 없으면 그 폴더의 도구가 아는 환경, 없으면 PATH 의 것. */
async function userPython(at: string, p: PythonProject): Promise<string[]> {
  if ((await venvBin(at)) !== null) {
    return ['python'];
  }
  if (p.names.has('uv.lock')) {
    return ['uv', 'run', '--no-sync', 'python'];
  }
  if (p.names.has('poetry.lock')) {
    return ['poetry', 'run', 'python'];
  }
  if (p.names.has('Pipfile')) {
    return ['pipenv', 'run', 'python'];
  }
  return [SYSTEM_PYTHON];
}

export const SYSTEM_PYTHON = isWindows() ? 'python' : 'python3';

/** 폴더 안 가상 환경의 실행 파일 폴더. 없으면 null. */
export async function venvBin(dir: string): Promise<string | null> {
  for (const name of ['.venv', 'venv', 'env']) {
    const bin = join(dir, name, isWindows() ? 'Scripts' : 'bin');
    if (await Bun.file(join(bin, isWindows() ? 'python.exe' : 'python')).exists()) {
      return bin;
    }
  }
  return null;
}

// ---------------------------------------------------------------- 설치

class InstallPlan {
  /** 받을 패키지 이름(소문자, `-` 로 맞춤). */
  readonly packages = new Set<string>();
  readonly #extra: string[] = [];
  readonly #steps: (extra: readonly string[]) => CheckStep[];

  constructor(packages: Iterable<string>, steps: (extra: readonly string[]) => CheckStep[]) {
    for (const name of packages) {
      this.packages.add(name);
    }
    this.#steps = steps;
  }

  /** 의존성에 적지 않고 쓰는 도구를 함께 받는다. */
  add(name: string): void {
    this.packages.add(name);
    this.#extra.push(name);
  }

  steps(): CheckStep[] {
    return this.#steps(this.#extra);
  }
}

async function installPlan(f: Finder, p: PythonProject, at: string): Promise<InstallPlan> {
  const project = table(p.toml.project);
  const extras = Object.entries(table(project['optional-dependencies'])).filter(([name]) => DEV_GROUP.test(name));
  const groups = table(p.toml['dependency-groups']);
  const tool = table(p.toml.tool);
  const step = (command: readonly string[], inputs: readonly string[], env?: Readonly<Record<string, string>>) =>
    pythonStep('install', p.dir, command, {
      inputs: inputs.map((i) => inDir(p.dir, i)),
      ...(env === undefined ? {} : { env }),
    });
  /** 잠금 파일에 없는 도구(시험 도구를 적지 않은 저장소)를 같은 환경에 더한다. */
  const more = (first: CheckStep, extra: readonly string[], command: readonly string[]) =>
    extra.length === 0 ? [first] : [first, { ...step([...command, ...extra], [], first.env), id: `python:install-more:${p.dir}` }];

  if (p.names.has('uv.lock')) {
    const wanted = [...new Set(['dev', ...strings(table(tool.uv)['default-groups'])])];
    const picked = Object.keys(groups).filter((g) => wanted.includes(g) || DEV_GROUP.test(g));
    const names = [
      ...strings(project.dependencies),
      ...extras.flatMap(([, v]) => strings(v)),
      ...picked.flatMap((g) => groupPackages(groups, g)),
      ...strings(table(tool.uv)['dev-dependencies']),
    ];
    const args = [
      ...(table(tool.uv).workspace === undefined ? [] : ['--all-packages']),
      ...extras.flatMap(([name]) => ['--extra', name]),
      ...picked.filter((g) => g !== 'dev').flatMap((g) => ['--group', g]),
    ];
    const sync = step(['uv', 'sync', '--frozen', ...args], ['uv.lock', 'pyproject.toml', '.python-version']);
    return new InstallPlan(names.map(packageName), (extra) => more(sync, extra, ['uv', 'pip', 'install']));
  }
  if (p.names.has('poetry.lock')) {
    const poetry = table(tool.poetry);
    const all = Object.entries(table(poetry.group));
    // 고르지 않아도 되는(`optional`) 그룹은 이름이 개발용일 때만 받는다
    const optional = all.filter(([name, g]) => table(g).optional === true && DEV_GROUP.test(name)).map(([name]) => name);
    const names = [
      ...strings(project.dependencies).map(packageName),
      ...extras.flatMap(([, v]) => strings(v)).map(packageName),
      ...Object.keys(groups).flatMap((g) => groupPackages(groups, g).map(packageName)),
      ...[
        poetry.dependencies,
        poetry['dev-dependencies'],
        ...all.filter(([n, g]) => table(g).optional !== true || optional.includes(n)).map(([, g]) => table(g).dependencies),
      ].flatMap((t) => Object.keys(table(t)).map(normalized)),
    ];
    const poetryExtras = [...new Set([...extras.map(([n]) => n), ...Object.keys(table(poetry.extras)).filter((n) => DEV_GROUP.test(n))])];
    const args = [...optional.flatMap((g) => ['--with', g]), ...poetryExtras.flatMap((e) => ['--extras', e])];
    const sync = step(['poetry', 'install', '--no-interaction', ...args], ['poetry.lock', 'pyproject.toml'], {
      POETRY_VIRTUALENVS_CREATE: 'true',
      POETRY_VIRTUALENVS_IN_PROJECT: 'true',
    });
    return new InstallPlan(names, (extra) => more(sync, extra, ['poetry', 'run', 'pip', 'install']));
  }
  if (p.names.has('pdm.lock')) {
    const pdm = table(table(tool.pdm)['dev-dependencies']);
    const names = [
      ...strings(project.dependencies),
      ...Object.keys(groups).flatMap((g) => groupPackages(groups, g)),
      ...Object.values(pdm).flatMap(strings),
      ...extras.flatMap(([, v]) => strings(v)),
    ];
    const args = extras.flatMap(([name]) => ['-G', name]);
    const sync = step(['pdm', 'sync', '-d', ...args], ['pdm.lock', 'pyproject.toml'], { PDM_IGNORE_ACTIVE_VENV: '1' });
    return new InstallPlan(names.map(packageName), (extra) => more(sync, extra, ['pdm', 'run', 'python', '-m', 'pip', 'install']));
  }
  if (p.names.has('Pipfile')) {
    let pipfile: Table = {};
    try {
      pipfile = table(Bun.TOML.parse(await text(join(at, 'Pipfile'))));
    } catch {
      f.notes.push(`${inDir(p.dir, 'Pipfile')}을 읽지 못했습니다`);
    }
    const names = ['packages', 'dev-packages'].flatMap((k) => Object.keys(table(pipfile[k])).map(normalized));
    const command = p.names.has('Pipfile.lock') ? ['pipenv', 'sync', '--dev'] : ['pipenv', 'install', '--dev', '--skip-lock'];
    const sync = step(command, ['Pipfile', 'Pipfile.lock'], { PIPENV_VENV_IN_PROJECT: '1', PIPENV_IGNORE_VIRTUALENVS: '1' });
    return new InstallPlan(names, (extra) => more(sync, extra, ['pipenv', 'run', 'pip', 'install']));
  }

  // 잠금 파일이 없다: venv 를 만들어 pip 로 받는다
  const listed = Object.keys(groups).filter((g) => DEV_GROUP.test(g));
  const loose = listed.flatMap((g) => groupPackages(groups, g));
  const packaged =
    p.toml['build-system'] !== undefined || p.names.has('setup.py') || (p.names.has('setup.cfg') && project.name === undefined);
  const direct = [...strings(project.dependencies), ...extras.flatMap(([, v]) => strings(v))];
  const setup =
    p.names.has('setup.py') || p.names.has('setup.cfg') ? `${await text(join(at, 'setup.py'))}\n${await text(join(at, 'setup.cfg'))}` : '';
  const names = [...direct, ...loose].map(packageName);
  const files = new Set<string>();
  for (const file of p.requirements) {
    names.push(...(await requirementNames(at, file, files)));
  }
  // `setup.py` 의 선택 의존성은 돌려 보지 않고는 모른다. 이름이 글에 있으면 받는다
  const setupExtras = [...setup.matchAll(/["']?\b(dev|tests?|testing)\b["']?\s*[:=]\s*(?:\[|\n)/g)].map((m) => m[1]!);
  const packageExtras = [...new Set([...extras.map(([name]) => name), ...(project.name === undefined ? setupExtras : [])])];
  for (const tool of ['pytest', 'mypy', 'ruff', 'flake8', 'pyright']) {
    if (packageExtras.length > 0 && new RegExp(`["'\\s]${tool}\\b`).test(setup)) {
      names.push(tool);
    }
  }
  return new InstallPlan(names, (extra) => {
    const args = [
      ...p.requirements.flatMap((r) => ['-r', r]),
      ...(packaged ? ['-e', packageExtras.length === 0 ? '.' : `.[${packageExtras.join(',')}]`] : direct),
      ...new Set([...loose, ...extra]),
    ];
    const venv = pythonStep('install', p.dir, venvCommand(f, wantedVersion(p.toml)), {
      inputs: [inDir(p.dir, '.python-version')],
    });
    const make = { ...venv, id: `python:venv:${p.dir}` };
    if (args.length === 0) {
      return [make];
    }
    const inputs = ['pyproject.toml', 'setup.py', 'setup.cfg', ...p.requirements, ...files];
    return [make, step(['python', '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', ...args], [...new Set(inputs)])];
  });
}

/** 저장소가 바라는 가장 낮은 Python 3 의 둘째 자리. 적지 않았으면 null. */
function wantedVersion(toml: Table): number | null {
  const requires = table(toml.project)['requires-python'];
  const m = typeof requires === 'string' ? /(?:>=|==|~=)\s*3\.(\d+)/.exec(requires) : null;
  return m === null ? null : Number(m[1]);
}

/** `.venv` 를 만드는 명령: 바라는 판의 Python, 그것이 없고 uv 가 있으면 uv(없는 판을 받아 온다). */
function venvCommand(f: Finder, minor: number | null): string[] {
  if (minor !== null) {
    for (let v = minor; v < minor + 8; v++) {
      if (f.which(`python3.${v}`) !== null) {
        return [`python3.${v}`, '-m', 'venv', '.venv'];
      }
    }
    if (f.which('uv') !== null) {
      return ['uv', 'venv', '--seed', '--clear', '.venv'];
    }
  }
  return [SYSTEM_PYTHON, '-m', 'venv', '.venv'];
}

/** 요구 목록의 패키지 이름. `-r` 로 부르는 파일도 따라간다(본 파일은 `seen` 에 더한다). */
async function requirementNames(at: string, file: string, seen: Set<string>): Promise<string[]> {
  if (seen.has(file) || file.startsWith('../')) {
    return [];
  }
  seen.add(file);
  const out: string[] = [];
  for (const raw of (await text(join(at, file))).split(/\r?\n/)) {
    const line = raw.trim();
    const other = /^(?:-r|--requirement|-c|--constraint)[\s=]*(\S+)/.exec(line);
    if (other !== null) {
      out.push(...(await requirementNames(at, posix.normalize(posix.join(dirOf(file), other[1]!)), seen)));
    } else if (/^[A-Za-z0-9]/.test(line)) {
      out.push(packageName(line));
    }
  }
  return out;
}

/** PEP 735 그룹의 패키지(`{include-group = "…"}` 까지). */
function groupPackages(groups: Table, name: string, seen: ReadonlySet<string> = new Set()): string[] {
  if (seen.has(name)) {
    return [];
  }
  const items = groups[name];
  return (Array.isArray(items) ? items : []).flatMap((item: unknown) => {
    if (typeof item === 'string') {
      return [item];
    }
    const other = table(item)['include-group'];
    return typeof other === 'string' ? groupPackages(groups, other, new Set([...seen, name])) : [];
  });
}

/** `Django[argon2]>=5; python_version > "3"` → `django`. */
const packageName = (spec: string): string => normalized(/^[A-Za-z0-9._-]+/.exec(spec.trim())?.[0] ?? '');
const normalized = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, '-');

type Table = Readonly<Record<string, unknown>>;

function table(v: unknown): Table {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Table) : {};
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const text = (file: string): Promise<string> => readFile(file, 'utf8').catch(() => '');
