import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import { checkBunVersion, checkCoreDep, checkEnvPrefix, checkEnvTemplate, checkErrorBody, checkTokens } from './checks-code.ts';
import {
  checkCi,
  checkClaudeMd,
  checkFiles,
  checkGitattributes,
  checkGitignore,
  checkPrTemplate,
  checkRulesDoc,
  type ProductRepo,
} from './checks-repo.ts';

/**
 * 제품 틀 점검. 세 제품(dev, research, video)이 같게 두기로 한 것을 제품 CI 에서 확인한다.
 *
 * 제품 `server/package.json` 에 스크립트를 두고 CI 의 server 작업에서 돌린다:
 * `"product:check": "bun --no-env-file node_modules/@forgestead/agent-core/src/product/product-check.ts"`.
 * 옵션: `--root <저장소 루트>`(기본: 지금 폴더에서 위로 `CLAUDE.md` 와 `server/` 가 있는 곳),
 * `--product <이름>`(기본: `server/package.json` 의 `<이름>-agent-server`), `--skip <검사,...>`,
 * `--allow-env-prefix <접두어,...>`(옛 설정 키). 문제가 있으면 줄마다 적고 종료 코드 1 로 끝난다.
 */

/** 검사 이름과 하는 일. 이름은 `--skip` 에 쓴다. */
export const CHECKS = {
  files: { about: '필수 파일', run: checkFiles },
  'rules-doc': { about: 'claude-md-rules.md 가 core 틀과 같다', run: checkRulesDoc },
  gitignore: { about: '.gitignore 필수 줄', run: checkGitignore },
  gitattributes: { about: '.gitattributes 필수 줄', run: checkGitattributes },
  'pr-template': { about: 'PR 틀의 절', run: checkPrTemplate },
  ci: { about: 'CI 핵심 단계', run: checkCi },
  'core-dep': { about: 'core 의존은 태그, 판이 설치본과 같다', run: checkCoreDep },
  'bun-version': { about: '.bun-version, @types/bun 이 core 와 같다', run: checkBunVersion },
  'claude-md': { about: 'CLAUDE.md 200줄 미만, 120자, 금지 글자', run: checkClaudeMd },
  'env-prefix': { about: '설정 키 접두어 <제품>_AGENT_', run: checkEnvPrefix },
  'env-template': { about: '.env.example = server/src/boot/env.template', run: checkEnvTemplate },
  tokens: { about: '화면 공통 토큰 값', run: checkTokens },
  'error-body': { about: '오류 본문 { ok: false, result }', run: checkErrorBody },
} as const satisfies Record<string, { readonly about: string; readonly run: (repo: ProductRepo) => string[] }>;

export type CheckName = keyof typeof CHECKS;

/** 검사 하나에서 나온 문제. */
export interface Finding {
  readonly check: CheckName;
  readonly message: string;
}

/** 검사를 모두 돌린다(`skip` 에 든 것은 건너뛴다). 문제가 없으면 빈 배열. */
export function runProductChecks(repo: ProductRepo, skip: readonly CheckName[] = []): Finding[] {
  const out: Finding[] = [];
  for (const [name, check] of Object.entries(CHECKS) as [CheckName, (typeof CHECKS)[CheckName]][]) {
    if (skip.includes(name)) {
      continue;
    }
    out.push(...check.run(repo).map((message) => ({ check: name, message })));
  }
  return out;
}

/** core 패키지 루트(이 파일에서 두 단계 위). */
const CORE_ROOT = resolve(import.meta.dir, '..', '..');

/** 점검하는 core 의 판과 `.bun-version`. */
export function coreInfo(root: string = CORE_ROOT): { version: string; bunVersion: string | null } {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string };
  const bunFile = join(root, '.bun-version');
  return { version: pkg.version, bunVersion: existsSync(bunFile) ? readFileSync(bunFile, 'utf8').trim() : null };
}

/** `from` 에서 위로 올라가며 `CLAUDE.md` 와 `server/` 가 함께 있는 폴더를 찾는다. 없으면 null. */
export function findProductRoot(from: string): string | null {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'CLAUDE.md')) && existsSync(join(dir, 'server'))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      return null;
    }
  }
}

/** `server/package.json` 의 이름(`<제품>-agent-server`)에서 제품 이름을 뽑는다. 꼴이 다르면 null. */
export function productName(root: string): string | null {
  const file = join(root, 'server', 'package.json');
  if (!existsSync(file)) {
    return null;
  }
  const name = (JSON.parse(readFileSync(file, 'utf8')) as { name?: string }).name ?? '';
  return /^([a-z]+)-agent-server$/.exec(name)?.[1] ?? null;
}

interface CliArgs {
  root?: string;
  product?: string;
  skip: CheckName[];
  allowEnvPrefixes: string[];
}

/** 명령 인자를 읽는다. 모르는 인자나 검사 이름이면 던진다. */
export function parseArgs(argv: readonly string[]): CliArgs {
  const args: CliArgs = { skip: [], allowEnvPrefixes: [] };
  const list = (v: string | undefined): string[] => (v ?? '').split(',').filter((s) => s !== '');
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} 에 값이 없습니다`);
    }
    i++;
    if (flag === '--root') {
      args.root = value;
    } else if (flag === '--product') {
      args.product = value;
    } else if (flag === '--skip') {
      for (const name of list(value)) {
        if (!(name in CHECKS)) {
          throw new Error(`모르는 검사입니다: ${name} (있는 것: ${Object.keys(CHECKS).join(', ')})`);
        }
        args.skip.push(name as CheckName);
      }
    } else if (flag === '--allow-env-prefix') {
      args.allowEnvPrefixes.push(...list(value));
    } else {
      throw new Error(`모르는 인자입니다: ${flag}`);
    }
  }
  return args;
}

/** 명령으로 돌릴 때. 종료 코드: 0 문제 없음, 1 문제 있음, 2 인자나 저장소를 못 찾음. */
export function main(argv: readonly string[], cwd: string = process.cwd()): number {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`product-check: ${(e as Error).message}`);
    return 2;
  }
  const root = args.root !== undefined ? resolve(cwd, args.root) : findProductRoot(cwd);
  if (root === null) {
    console.error('product-check: 제품 저장소 루트(CLAUDE.md 와 server/ 가 있는 폴더)를 찾지 못했습니다. --root 로 줍니다');
    return 2;
  }
  const product = args.product ?? productName(root);
  if (product === null) {
    console.error('product-check: 제품 이름을 알 수 없습니다(server/package.json 이름이 <제품>-agent-server 가 아님). --product 로 줍니다');
    return 2;
  }
  const core = coreInfo();
  const repo: ProductRepo = {
    root,
    product,
    coreVersion: core.version,
    bunVersion: core.bunVersion,
    allowEnvPrefixes: args.allowEnvPrefixes,
  };
  const findings = runProductChecks(repo, args.skip);
  const ran = Object.keys(CHECKS).length - args.skip.length;
  if (findings.length === 0) {
    console.log(`product-check: ${basename(root)} (${product}) 검사 ${ran}개 통과(core ${core.version})`);
    return 0;
  }
  for (const f of findings) {
    console.error(`[${f.check}] ${f.message}`);
  }
  console.error(`product-check: 문제 ${findings.length}개(core ${core.version}, 틀: @forgestead/agent-core/product/template/)`);
  return 1;
}

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
