import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { bundledPackages, noticesText, packageNotice, uniqueNotices, vendorNotices, webNotices } from './notices.ts';

/**
 * 제품을 실행 파일 하나로 묶는다. dev-agent `scripts/build.ts` 에서 옮겼다. 제품의 `scripts/build.ts` 가 부른다:
 * `bun run build [-- --target=<Bun 대상>] [--outfile=<경로>]`.
 *
 * 화면 파일(`server/static`)과 제품이 준 파일(`files`)을 실행 파일 안에 넣는다. 파일마다 `import … with { type: 'file' }` 를 쓴
 * 모듈을 `server/dist/.build/` 에 만들고, 그것을 등록한 뒤 앱(`src/main.ts`)을 시작하는 진입점을 컴파일한다. 파일을 진입점으로 그냥
 * 넘기면 Bun 이 HTML, JS 를 묶어 버려 내용이 바뀐다(dev 실측). Bun 의 `.env`, bunfig 자동 읽기는 끈다.
 * 옆에 서드파티 목록(`THIRD_PARTY_NOTICES.md`)을 쓴다.
 */
export interface BuildOptions {
  /** 제품의 `server/` 폴더(절대 경로). */
  readonly serverDir: string;
  /** 실행 파일 이름(예: `research-agent`). */
  readonly name: string;
  /** 제품 이름(예: `Research Agent`). */
  readonly appName: string;
  /** 화면 앱 빌드의 폴더(`static` 아래). */
  readonly appDir?: string;
  /** 함께 넣을 다른 화면 앱 빌드의 폴더(`static` 아래). 통합 틀의 폰 웹앱처럼 앱이 둘일 때 */
  readonly moreAppDirs?: readonly string[];
  /** 화면 말고 더 넣을 파일: 이름 → 절대 경로. 앱은 `platform/embedded-files.ts` 로 읽는다. */
  readonly files?: Readonly<Record<string, string>>;
  /** 앱 말고 따로 묶어 `files` 로 넣는 코드의 입력 파일(빌드 메타 정보의 `inputs`). 거기 묶인 패키지도 서드파티 목록에 적는다. */
  readonly bundledInputs?: readonly string[];
  /** 묶지 않을 모듈: 깔지 않은 선택 의존을 `require` 하는 패키지가 있을 때(예: playwright-core 의 `chromium-bidi`). */
  readonly external?: readonly string[];
  /** `--target`, `--outfile` 을 읽을 인자. */
  readonly argv?: readonly string[];
}

/** 폴더 안의 파일(상대 경로, `/` 구분, 정렬). */
export function listFiles(root: string, dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => {
      const path = join(dir, e.name);
      return e.isDirectory() ? listFiles(root, path) : e.isFile() ? [relative(root, path).split('\\').join('/')] : [];
    })
    .sort();
}

/** 넣을 화면 파일. 빌드의 부산물(`<앱>/.vite/`)은 뺀다. 화면 앱이 없으면 던진다(화면 없는 실행 파일을 만들지 않는다). */
export function screenFiles(staticDir: string, ...appDirs: readonly string[]): string[] {
  const files = statSync(staticDir, { throwIfNoEntry: false })?.isDirectory()
    ? listFiles(staticDir).filter((f) => !appDirs.some((d) => f.startsWith(`${d}/.vite/`)) && !f.split('/').at(-1)!.startsWith('.'))
    : [];
  const missing = appDirs.map((d) => `${d}/index.html`).find((index) => !files.includes(index));
  if (missing !== undefined) {
    throw new Error(`화면 앱 빌드가 없습니다(${missing}): web 에서 bun install, bun run build 를 먼저 돌리세요.`);
  }
  return files;
}

/** 파일 목록 모듈의 글. 가져오기 경로는 `fromDir` 기준이고 JSON 글자로 넣는다(따옴표, 역슬래시가 든 이름도 그대로). */
export function filesModule(files: Readonly<Record<string, string>>, fromDir: string): string {
  const names = Object.keys(files);
  const spec = (name: string) => {
    const path = relative(fromDir, files[name]!).split('\\').join('/');
    return JSON.stringify(path.startsWith('.') ? path : `./${path}`);
  };
  return [
    '// 생성됨(agent-core product/build-executable.ts). 고치지 않는다',
    ...names.map((name, i) => `import f${i} from ${spec(name)} with { type: 'file' };`),
    '',
    'export const FILES: Readonly<Record<string, string>> = {',
    ...names.map((name, i) => `  ${JSON.stringify(name)}: f${i},`),
    '};',
    '',
  ].join('\n');
}

const ENTRY = `// 생성됨(agent-core product/build-executable.ts). 고치지 않는다
import { registerEmbeddedStatic } from '@forgestead/agent-core/http/embedded-static.ts';
import { registerEmbeddedFiles } from '@forgestead/agent-core/platform/embedded-files.ts';
import { FILES } from './files.ts';
import { FILES as SCREENS } from './screens.ts';

registerEmbeddedStatic(SCREENS);
registerEmbeddedFiles(FILES);
// 넣은 파일을 등록한 뒤에 앱을 시작한다(정적 import 는 이 모듈 본문보다 먼저 실행된다)
await import('../../src/main.ts');
`;

export async function buildExecutable(o: BuildOptions): Promise<void> {
  const argv = o.argv ?? process.argv.slice(2);
  const option = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const target = option('target');
  const outfile = resolve(o.serverDir, option('outfile') ?? `dist/${o.name}`);
  const appDirs = [o.appDir ?? 'app', ...(o.moreAppDirs ?? [])];
  const extra = o.files ?? {};
  const staticDir = join(o.serverDir, 'static');
  const buildDir = join(o.serverDir, 'dist', '.build');
  const screens = Object.fromEntries(screenFiles(staticDir, ...appDirs).map((f) => [f, join(staticDir, f)]));

  rmSync(buildDir, { recursive: true, force: true });
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(join(buildDir, 'screens.ts'), filesModule(screens, buildDir));
  writeFileSync(join(buildDir, 'files.ts'), filesModule(extra, buildDir));
  writeFileSync(join(buildDir, 'entry.ts'), ENTRY);

  const result = await Bun.build({
    entrypoints: [join(buildDir, 'entry.ts')],
    metafile: true,
    external: [...(o.external ?? [])],
    compile: {
      ...(target === undefined ? {} : { target: target as Bun.Build.CompileTarget }),
      outfile,
      autoloadDotenv: false,
      autoloadBunfig: false,
    },
  });
  if (!result.success) {
    throw new AggregateError(result.logs, '실행 파일을 만들지 못했습니다.');
  }
  const out = result.outputs[0]?.path ?? outfile;
  const count = Object.keys(screens).length + Object.keys(extra).length;
  console.log(`${out} (${target ?? '이 PC'}): 넣은 파일 ${count}개, ${(statSync(out).size / 1024 / 1024).toFixed(1)}MB`);

  // 메타 정보는 Bun 판에 따라 글(JSON)이나 객체로 온다
  const meta = (typeof result.metafile === 'string' ? JSON.parse(result.metafile) : result.metafile) as
    { inputs?: Record<string, unknown> } | undefined;
  const inputs = Object.keys(meta?.inputs ?? {});
  if (inputs.length === 0) {
    throw new Error('빌드 메타 정보에 입력 파일이 없어 서드파티 목록을 만들 수 없습니다.');
  }
  const { version } = JSON.parse(readFileSync(join(o.serverDir, 'package.json'), 'utf8')) as { version: string };
  const notices = noticesText({
    appName: o.appName,
    appVersion: version,
    bunVersion: Bun.version,
    packages: uniqueNotices([
      ...bundledPackages([...inputs, ...Object.values(extra), ...(o.bundledInputs ?? [])], process.cwd()).map((dir) => packageNotice(dir)),
      ...appDirs.flatMap((d) => webNotices(join(staticDir, d))),
    ]),
    vendors: vendorNotices(staticDir),
  });
  writeFileSync(join(dirname(out), 'THIRD_PARTY_NOTICES.md'), notices);
  console.log(`THIRD_PARTY_NOTICES.md: 서드파티 ${notices.match(/^## /gm)?.length ?? 0}건`);
}
