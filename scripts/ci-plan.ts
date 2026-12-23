/**
 * 바뀐 파일을 보고 CI 가 돌릴 작업을 정한다(`.github/workflows/ci.yml` 의 plan 작업).
 * 환경 변수 `BASE`(비교할 커밋), `EVENT`, `PRIVATE` 를 읽어 `jobs=<JSON>`, `e2e=<true|false>` 를 찍는다.
 */
export interface Unit {
  readonly name: string;
  /** 이 폴더 아래가 바뀌면 돌린다. */
  readonly root: string;
  /** 시험을 돌릴 폴더. */
  readonly main: string;
  /** 화면 앱 폴더. 둘이면 빈칸으로 잇고, 없으면 빈 글. */
  readonly web: string;
  /** 실행 파일 이름. 없으면 빈 글. */
  readonly exe: string;
  /** 제품 틀 점검(`product:check`)을 돌린다. */
  readonly product: boolean;
  readonly lint: boolean;
  /** macOS, Windows 에서도 확인하는 때: 늘, main 에 병합했을 때만, 안 함. */
  readonly allOs: 'always' | 'main' | 'never';
  /** 코드가 무엇이든 바뀌면 돌린다. */
  readonly always?: boolean;
}

const product = (name: string, allOs: Unit['allOs']): Unit => ({
  name,
  root: `apps/${name}/`,
  main: `apps/${name}/server`,
  web: `apps/${name}/web`,
  exe: `${name}-agent`,
  product: true,
  lint: true,
  allOs,
});

export const UNITS: readonly Unit[] = [
  { name: 'core', root: 'packages/core/', main: 'packages/core', web: '', exe: '', product: false, lint: true, allOs: 'always' },
  { name: 'contract', root: 'packages/contract/', main: 'packages/contract', web: '', exe: '', product: false, lint: true, allOs: 'never' },
  { name: 'ui', root: 'packages/ui/', main: 'packages/ui', web: '', exe: '', product: false, lint: true, allOs: 'never' },
  { name: 'platform', root: 'apps/platform/', main: 'apps/platform/server', web: 'apps/platform/web apps/platform/phone', exe: 'agent-platform', product: false, lint: true, allOs: 'main' },
  product('dev', 'main'),
  product('research', 'never'),
  product('video', 'never'),
  // 플랫폼을 골라 함께 띄워 보고, 폰이 읽는 모양을 맞춰 본다. 어느 쪽을 고쳐도 깨질 수 있어 늘 돌린다
  { name: 'together', root: 'tests/', main: 'tests', web: '', exe: '', product: false, lint: true, allOs: 'never', always: true },
];

/**
 * arm64 러너(`macos-latest`)는 GitHub 에 자리가 없으면 15분 뒤 취소된다(2026-12-24 실측).
 * Intel 러너는 바로 잡힌다. arm64 실행 파일은 릴리스(`release.yml` 의 native)가 arm64 러너에서 띄워 본다.
 */
const MACOS = 'macos-15-intel';

export interface Job extends Pick<Unit, 'name' | 'main' | 'web' | 'exe' | 'product' | 'lint'> {
  readonly os: string;
}

export interface Context {
  readonly main: boolean;
  /** 비공개 저장소는 러너 시간이 비용이고 macOS, Windows 는 더 비싸 Ubuntu 만 돌린다. */
  readonly privateRepo: boolean;
}

/** 문서만 바뀐 것은 확인할 것이 없다. 제품 틀 점검이 보는 `CLAUDE.md`, `.claude/` 와 틀(`src/`)은 문서로 치지 않는다. */
function isDoc(file: string): boolean {
  if (file.includes('/src/') || file.includes('.claude/') || file.endsWith('CLAUDE.md')) {
    return false;
  }
  return /(^|\/)docs\//.test(file) || /^((apps|packages)\/[^/]+\/)?[^/]+\.md$/.test(file);
}

/** `files` 가 null 이면(비교할 커밋을 모르면) 모두 돌린다. */
export function plan(files: readonly string[] | null, ctx: Context): { jobs: Job[]; e2e: boolean } {
  const code = files?.filter((f) => !isDoc(f)) ?? null;
  // core 와 루트 파일(잠금 파일, 워크플로)은 모든 플랫폼에 닿는다
  const all = code === null || code.some((f) => f.startsWith('packages/') || !UNITS.some((u) => f.startsWith(u.root)));
  const picked = UNITS.filter((u) => all || (u.always === true && code.length > 0) || code.some((f) => f.startsWith(u.root)));
  const jobs = picked.flatMap((u) => {
    const { name, main, web, exe, product, lint } = u;
    const wide = !ctx.privateRepo && (u.allOs === 'always' || (u.allOs === 'main' && ctx.main));
    const oses = wide ? ['ubuntu-latest', MACOS, 'windows-latest'] : ['ubuntu-latest'];
    return oses.map((os) => ({ name, main, web, exe, product, lint, os }));
  });
  return { jobs, e2e: picked.some((u) => u.name === 'dev') };
}

function changedFiles(base: string): string[] | null {
  // 새 브랜치의 첫 푸시는 앞 커밋이 0 으로 온다
  if (!/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) {
    return null;
  }
  const out = Bun.spawnSync(['git', 'diff', '--name-only', '--no-renames', '-z', `${base}...HEAD`]);
  return out.success
    ? out.stdout
        .toString()
        .split('\0')
        .filter((f) => f !== '')
    : null;
}

if (import.meta.main) {
  const result = plan(changedFiles(process.env.BASE ?? ''), {
    main: process.env.EVENT !== 'pull_request',
    privateRepo: process.env.PRIVATE === 'true',
  });
  console.log(`jobs=${JSON.stringify(result.jobs)}`);
  console.log(`e2e=${result.e2e}`);
}
