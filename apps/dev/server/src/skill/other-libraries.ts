import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

import { dirOf } from '../checks/files.ts';

/** Python, Go, Rust, Ruby, PHP, .NET 저장소의 언어와 주요 라이브러리 버전. 잠금 파일이 있으면 실제로 받은 버전을 읽는다. */

const MAX_READ = 40;

export const OTHER_LIBRARY_FILE =
  /(^|\/)(pyproject\.toml|[^/]*requirements[^/]*\.txt|requirements\/[^/]+\.txt|(uv|poetry|pdm)\.lock|Pipfile(\.lock)?|go\.mod|Cargo\.(toml|lock)|Gemfile\.lock|composer\.(json|lock)|[^/]+\.(cs|fs|vb)proj|Directory\.(Packages|Build)\.props)$/;

export interface FoundLibrary {
  readonly name: string;
  readonly version: string | null;
  readonly file: string;
}

const PYTHON: Readonly<Record<string, string>> = {
  django: 'Django',
  djangorestframework: 'Django REST framework',
  fastapi: 'FastAPI',
  flask: 'Flask',
  pydantic: 'Pydantic',
  sqlalchemy: 'SQLAlchemy',
  celery: 'Celery',
  numpy: 'NumPy',
  pandas: 'pandas',
  torch: 'PyTorch',
  pytest: 'pytest',
};
const GO: Readonly<Record<string, string>> = {
  'github.com/gin-gonic/gin': 'Gin',
  'github.com/labstack/echo': 'Echo',
  'github.com/gofiber/fiber': 'Fiber',
  'gorm.io/gorm': 'GORM',
};
const RUST: Readonly<Record<string, string>> = { axum: 'axum', 'actix-web': 'Actix Web', tokio: 'Tokio', diesel: 'Diesel', sqlx: 'SQLx' };
const RUBY: Readonly<Record<string, string>> = { rails: 'Ruby on Rails', sinatra: 'Sinatra', sidekiq: 'Sidekiq', rspec: 'RSpec' };
const PHP: Readonly<Record<string, string>> = {
  'laravel/framework': 'Laravel',
  'symfony/framework-bundle': 'Symfony',
  'doctrine/orm': 'Doctrine ORM',
  'phpunit/phpunit': 'PHPUnit',
};
const DOTNET: Readonly<Record<string, string>> = {
  'Microsoft.EntityFrameworkCore': 'Entity Framework Core',
  xunit: 'xUnit',
  'xunit.v3': 'xUnit v3',
};

const LOCKS = /(^|\/)((uv|poetry|pdm)\.lock|Pipfile\.lock|Cargo\.lock|composer\.lock)$/;

export async function otherLibraries(root: string, files: readonly string[]): Promise<FoundLibrary[]> {
  // 잠금 파일부터 읽는다: 같은 폴더의 `>=` 범위보다 정확하다
  const order = [...files].sort((a, b) => Number(LOCKS.test(b)) - Number(LOCKS.test(a))).slice(0, MAX_READ);
  const out: FoundLibrary[] = [];
  const locked = new Set<string>();
  for (const file of order) {
    const text = await readFile(join(root, file), 'utf8').catch(() => '');
    for (const { name, version } of read(posix.basename(file), text)) {
      const key = `${dirOf(file)}\0${name}`;
      if (LOCKS.test(file)) {
        locked.add(key);
      } else if (locked.has(key)) {
        continue;
      }
      out.push({ name, version, file });
    }
  }
  return out;
}

type Entry = Pick<FoundLibrary, 'name' | 'version'>;

function read(file: string, text: string): Entry[] {
  if (/^(uv|poetry|pdm)\.lock$/.test(file)) {
    return inTomlLock(text, PYTHON);
  }
  if (file === 'Cargo.lock') {
    return inTomlLock(text, RUST);
  }
  if (file === 'Pipfile.lock') {
    const json = parsed(text);
    return Object.entries({ ...object(json.develop), ...object(json.default) }).flatMap(([pkg, v]) =>
      named(PYTHON, pkg, pinned(String(object(v).version ?? ''))),
    );
  }
  if (file === 'pyproject.toml' || file === 'Pipfile' || file.endsWith('.txt')) {
    return inPython(text);
  }
  if (file === 'go.mod') {
    const go = /^go\s+(\d[\w.]*)/m.exec(text)?.[1];
    return [
      ...(go === undefined ? [] : [{ name: 'Go', version: go }]),
      // `// indirect` 는 직접 쓰지 않는 것이다. `/v5` 는 이름이 아니라 메이저 버전이다
      ...[...text.matchAll(/^\s*(?:require\s+)?([\w./-]+?)(?:\/v\d+)?\s+v(\d[\w.+-]*)\s*$/gm)].flatMap((m) => named(GO, m[1]!, m[2]!)),
    ];
  }
  if (file === 'Cargo.toml') {
    const rust = /^rust-version\s*=\s*"([\d.]+)"/m.exec(text)?.[1];
    return [
      ...(rust === undefined ? [] : [{ name: 'Rust', version: rust }]),
      ...[...text.matchAll(/^([\w-]+)\s*=\s*(?:"|\{[^}\n]*\bversion\s*=\s*")([^"\n]+)"/gm)].flatMap((m) =>
        named(RUST, m[1]!, pinned(m[2]!, true)),
      ),
    ];
  }
  if (file === 'Gemfile.lock') {
    const ruby = /^RUBY VERSION\s+ruby (\d[\d.]*)/m.exec(text)?.[1];
    return [
      ...(ruby === undefined ? [] : [{ name: 'Ruby', version: ruby }]),
      // 네 칸은 받은 gem, 여섯 칸은 그 gem 이 바라는 범위다
      ...[...text.matchAll(/^ {4}([\w-]+) \((\d[\w.]*)\)$/gm)].flatMap((m) => named(RUBY, m[1]!, m[2]!)),
    ];
  }
  if (file === 'composer.lock') {
    const json = parsed(text);
    return [json.packages, json['packages-dev']]
      .flatMap((v) => (Array.isArray(v) ? v : []))
      .flatMap((p) => named(PHP, String(object(p).name), pinned(String(object(p).version ?? ''), true)));
  }
  if (file === 'composer.json') {
    const json = parsed(text);
    const all = { ...object(json['require-dev']), ...object(json.require) };
    return [
      ...(typeof all.php === 'string' ? [{ name: 'PHP', version: /\d[\d.]*/.exec(all.php)?.[0] ?? null }] : []),
      ...Object.entries(all).flatMap(([pkg, range]) => named(PHP, pkg, pinned(String(range)))),
    ];
  }
  const target = /<TargetFrameworks?>\s*([^<;\s]+)/.exec(text)?.[1];
  return [
    ...(target === undefined ? [] : [{ name: '.NET', version: /^net(?:coreapp|standard)?(\d[\d.]*)/.exec(target)?.[1] ?? null }]),
    ...[...text.matchAll(/<Package(?:Reference|Version)\s+Include="([^"]+)"[^>]*?\bVersion="([^"]+)"/g)].flatMap((m) =>
      named(DOTNET, m[1]!, pinned(m[2]!, true)),
    ),
  ];
}

const named = (table: Readonly<Record<string, string>>, pkg: string, version: string | null): Entry[] =>
  Object.hasOwn(table, pkg) ? [{ name: table[pkg]!, version }] : [];

/** `[[package]]` 아래의 `name = "…"`, `version = "…"`. */
function inTomlLock(text: string, table: Readonly<Record<string, string>>): Entry[] {
  return [...text.matchAll(/^name = "([^"]+)"\r?\nversion = "([^"]+)"/gm)].flatMap((m) => named(table, m[1]!, m[2]!));
}

/** `requests>=2`, `"django ~= 5.0"`, `django = "^5.0"`(Poetry, Pipfile). */
function inPython(text: string): Entry[] {
  const python = /^\s*(?:requires-python|python(?:_version)?)\s*=\s*["'][^\d"']*(3\.\d+)/m.exec(text)?.[1];
  const out: Entry[] = python === undefined ? [] : [{ name: 'Python(최저 버전)', version: python }];
  const body = text.replace(/^\s*#.*$/gm, '');
  for (const [pkg, name] of Object.entries(PYTHON)) {
    const m = new RegExp(
      `(?:^|["'\\[,])[ \\t]*${pkg}(?:\\[[^\\]\\n]*\\])?(?![\\w.-])[ \\t]*(?:=[ \\t]*(?:\\{[^}\\n]*version[ \\t]*=[ \\t]*)?["'])?([^"'\\n;#]*)`,
      'im',
    ).exec(body);
    if (m !== null) {
      out.push({ name, version: pinned(m[1]!) });
    }
  }
  return out;
}

/**
 * 범위에서 버전 하나를 정한다. 위가 열린 `>=1.10` 은 지금 무엇을 쓰는지 알 수 없어 null 이다(1 로 적으면 2 를 쓰는 저장소를 잘못 읽는다).
 * `bare` 는 기호 없는 숫자가 버전인 곳(Cargo, NuGet).
 */
function pinned(range: string, bare = false): string | null {
  const m = /^\s*(==|===|~=|\^|~>|~|v)?\s*(\d[\w.+-]*)/.exec(range);
  if (m !== null && (m[1] !== undefined || bare || /^\d+(\.\d+)*(\.\*)?$/.test(range.trim()))) {
    return m[2]!.replace(/\.$/, '');
  }
  // `>=5.0,<6` 처럼 같은 메이저에 묶인 범위
  const from = />=\s*(\d+)([\w.]*)/.exec(range);
  const to = /<\s*(\d+)(?:\.(\d+))?/.exec(range);
  const sameMajor =
    from !== null &&
    to !== null &&
    (Number(to[1]) === Number(from[1]) || (Number(to[1]) === Number(from[1]) + 1 && Number(to[2] ?? 0) === 0));
  return sameMajor ? `${from[1]}${from[2]}` : null;
}

function parsed(text: string): Record<string, unknown> {
  try {
    return object(JSON.parse(text));
  } catch {
    return {};
  }
}

const object = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
