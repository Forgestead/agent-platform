import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * 함께 배포하는 서드파티 소프트웨어 목록(`THIRD_PARTY_NOTICES.md`). 빌드(`build-executable.ts`)가 실행 파일 옆에 쓴다.
 * dev-agent `scripts/notices.ts` 에서 옮겼다(제품 이름만 인자로 받는다).
 * 빌드가 **실제로 묶은 패키지만** 적는다(빌드 메타 정보의 입력 파일에서 `node_modules/<패키지>` 를 뽑는다) — 설치만 되고 묶이지 않은 것
 * (선택 의존성의 Claude Code 실행 파일 등)은 넣지 않는다. 화면에 넣은 외부 파일(`vendor/*`)과 Bun 런타임도 적는다.
 */

export interface PackageNotice {
  readonly name: string;
  readonly version: string;
  readonly license: string;
  readonly homepage: string | null;
  /** 패키지에 든 라이선스 파일의 글(없으면 null) */
  readonly text: string | null;
  /** 패키지에 든 NOTICE 파일의 글. Apache-2.0 4(d) 에 따라 함께 싣는다(없으면 항목이 없다). */
  readonly notice?: string;
}

/**
 * 빌드 입력 경로들에서 묶인 패키지의 폴더(정렬, 중복 없음). 같은 패키지의 다른 판이 둘 묶이면(위 단계와 중첩된 node_modules) 둘 다 —
 * 이름으로만 모으면 한 판이 빠진다.
 */
export function bundledPackages(inputs: readonly string[], cwd: string): string[] {
  const out = new Set<string>();
  for (const input of inputs) {
    // Windows 에서 다른 드라이브의 파일은 메타 정보에 `../../C:/…` 꼴로 적힌다. 드라이브부터가 절대 경로다
    const path = resolve(cwd, input.replace(/^.*[\\/](?=[A-Za-z]:[\\/])/, ''))
      .split('\\')
      .join('/');
    const at = path.lastIndexOf('/node_modules/');
    if (at < 0) {
      continue;
    }
    const m = /^((?:@[^/]+\/)?[^/]+)\//.exec(path.slice(at + '/node_modules/'.length));
    if (m !== null) {
      out.add(`${path.slice(0, at)}/node_modules/${m[1]}`);
    }
  }
  const name = (dir: string) => dir.slice(dir.lastIndexOf('/node_modules/') + '/node_modules/'.length);
  return [...out].sort((a, b) => name(a).localeCompare(name(b)) || a.localeCompare(b));
}

const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i;
const NOTICE_FILE = /^notice(\.(md|txt))?$/i;

/** 폴더에서 이름이 맞는 첫 파일의 글(없으면 null). */
function fileText(dir: string, pattern: RegExp): string | null {
  const file = existsSync(dir) ? readdirSync(dir).find((n) => pattern.test(n)) : undefined;
  return file === undefined ? null : readFileSync(join(dir, file), 'utf8').trim();
}

/** 패키지의 글과 넣어 둔 글. 다른 소프트웨어를 묶어 낸 패키지(unpdf 안의 pdf.js)는 둘 다 싣는다. */
function joined(own: string | null, extra: string | null): string | null {
  return own !== null && extra !== null && own !== extra ? `${own}\n\n${extra}` : (own ?? extra);
}

/** 패키지 맨 위, 없으면 `dist/`(pretendard 가 여기 싣는다). */
function licenseText(dir: string): string | null {
  return fileText(dir, LICENSE_FILE) ?? fileText(join(dir, 'dist'), LICENSE_FILE);
}

/**
 * 라이선스 파일을 싣지 않은 패키지의 라이선스 글(`product/licenses/<이름>.txt`, 범위 이름의 `/` 는 `__`).
 * 그 패키지 저장소의 같은 판 LICENSE 를 넣어 둔다 — 예: drizzle-orm(Apache-2.0 은 받는 사람에게 라이선스 글을 주어야 한다).
 * 패키지가 다른 소프트웨어를 묶었으면 그 라이선스 글을 넣어 둔다(unpdf 의 pdf.js). 패키지의 글 뒤에 붙는다.
 * 저장소의 그 폴더에도 LICENSE 가 없으면(proxy-agent-negotiate) 같은 저장소, 같은 저자의 옆 패키지 것을 넣는다.
 */
export const LICENSE_OVERRIDES = resolve(import.meta.dir, 'licenses');

/**
 * 패키지 폴더 하나의 알림(이름·버전·라이선스·라이선스 글, 있으면 NOTICE 글).
 * `overrides` 폴더에 넣어 둔 글이 있으면 함께 싣는다.
 */
export function packageNotice(dir: string, overrides: string = LICENSE_OVERRIDES): PackageNotice {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
    license?: string | { type?: string };
    homepage?: string;
    repository?: string | { url?: string };
  };
  const license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? '알 수 없음');
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const notice = fileText(dir, NOTICE_FILE);
  return {
    name: pkg.name,
    version: pkg.version,
    license,
    homepage: pkg.homepage ?? repo?.replace(/^git\+/, '').replace(/\.git$/, '') ?? null,
    text: joined(licenseText(dir), overrideText(overrides, pkg.name)),
    ...(notice === null ? {} : { notice }),
  };
}

function overrideText(dir: string, name: string): string | null {
  const file = join(dir, `${name.replaceAll('/', '__')}.txt`);
  return existsSync(file) ? readFileSync(file, 'utf8').trim() : null;
}

/** 같은 이름·판은 하나로(다른 폴더에 같은 판이 묶였을 때). */
export function uniqueNotices(notices: readonly PackageNotice[]): PackageNotice[] {
  const seen = new Set<string>();
  return notices.filter((n) => {
    const key = `${n.name}@${n.version}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * 화면 앱(`web/`)이 묶은 패키지(React 등). 화면 빌드(Vite `build.license`)가 `app/.vite/license.json` 에 남긴 목록을 읽는다 —
 * 이름·버전·라이선스 식별자·라이선스 글. 파일이 없으면 오류(화면 빌드 없이 실행 파일을 만들지 않는다).
 */
export function webNotices(appDir: string): PackageNotice[] {
  const file = join(appDir, '.vite', 'license.json');
  if (!existsSync(file)) {
    throw new Error(`화면 빌드의 라이선스 목록이 없습니다: ${file} — web 에서 bun run build 를 먼저 실행하세요`);
  }
  const list = JSON.parse(readFileSync(file, 'utf8')) as {
    name: string;
    version: string;
    identifier?: string | null;
    text?: string | null;
  }[];
  return list.map((p) => ({
    name: p.name,
    version: p.version,
    license: p.identifier ?? '알 수 없음',
    homepage: `https://www.npmjs.com/package/${p.name}`,
    text: p.text?.trim() || null,
  }));
}

/** 화면에 넣은 외부 파일(`vendor/<이름>/`): 라이선스 글과 VERSION.md 의 첫 내용. */
export function vendorNotices(staticDir: string): { name: string; version: string | null; text: string | null }[] {
  const vendor = join(staticDir, 'vendor');
  if (!existsSync(vendor)) {
    return [];
  }
  return readdirSync(vendor, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => {
      const dir = join(vendor, e.name);
      const versionFile = join(dir, 'VERSION.md');
      const info = existsSync(versionFile) ? readFileSync(versionFile, 'utf8') : '';
      // VERSION.md 의 첫 제목이 이름(`# highlight.js (vendored)`), 굵은 글씨가 버전(`**11.12.0**`)
      const name = /^#\s+(.+?)(?:\s+\(.*\))?\s*$/m.exec(info)?.[1] ?? e.name;
      const version = /\*\*([^*]+)\*\*/.exec(info)?.[1] ?? null;
      return { name, version, text: licenseText(dir) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function noticesText(opts: {
  readonly appName: string;
  readonly appVersion: string;
  readonly bunVersion: string;
  readonly packages: readonly PackageNotice[];
  readonly vendors: readonly { name: string; version: string | null; text: string | null }[];
}): string {
  const out: string[] = [
    '# 함께 배포하는 서드파티 소프트웨어',
    '',
    `${opts.appName} ${opts.appVersion} 실행 파일(모든 OS 용 같음)에 들어 있는 서드파티 소프트웨어와 그 라이선스입니다. 빌드가 실제로 묶은 것만 적었습니다.`,
    '',
    `## Bun ${opts.bunVersion} (런타임)`,
    '',
    '실행 파일은 Bun 런타임을 품고 있습니다. Bun 은 MIT 라이선스이고, 정적으로 링크한 JavaScriptCore(LGPL-2.0) 등 여러 오픈소스 구성 요소를 포함합니다.',
    `구성 요소와 라이선스 전문: https://github.com/oven-sh/bun/blob/bun-v${opts.bunVersion}/LICENSE.md`,
    'LGPL 구성 요소의 소스: https://github.com/oven-sh/WebKit',
    '',
  ];
  for (const p of opts.packages) {
    out.push(`## ${p.name} ${p.version} — ${p.license}`, '');
    if (p.homepage !== null) {
      out.push(p.homepage, '');
    }
    if (p.text === null) {
      // 라이선스 글 없이 배포하지 않는다(빌드가 멈춘다)
      throw new Error(
        `라이선스 글이 없는 패키지: ${p.name} ${p.version}(${p.license}) — 그 저장소의 LICENSE 를 agent-core src/product/licenses/${p.name.replaceAll('/', '__')}.txt 로 넣으세요`,
      );
    }
    out.push(fence(p.text), '');
    if (p.notice !== undefined) {
      out.push('NOTICE:', '', fence(p.notice), '');
    }
  }
  for (const v of opts.vendors) {
    out.push(`## ${v.name}${v.version === null ? '' : ` ${v.version}`} (화면에 넣은 파일)`, '');
    out.push(v.text === null ? '(라이선스 파일이 없습니다.)' : fence(v.text), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

function fence(text: string): string {
  const ticks = text.includes('```') ? '````' : '```';
  return `${ticks}\n${text}\n${ticks}`;
}
