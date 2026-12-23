import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { readTemplate, toLf } from './template.ts';

/** 점검할 제품 저장소. */
export interface ProductRepo {
  /** 저장소 루트(`CLAUDE.md`, `server/`, `web/` 이 있는 폴더). */
  readonly root: string;
  /** 제품 이름(`dev`, `research`, `video`). 환경 변수 접두어 `<제품>_AGENT_` 를 만든다. */
  readonly product: string;
  /** 점검하는 core 의 판(`0.5.0`). 제품의 의존 태그와 맞춰 본다. */
  readonly coreVersion: string;
  /** core 의 `.bun-version`. 읽지 못하면 null(그때는 제품 안에서 판이 서로 같은지만 본다). */
  readonly bunVersion: string | null;
  /** `<제품>_AGENT_` 말고도 받는 환경 변수 접두어(옛 키). 비어 있으면 공통 키만 받는다. */
  readonly allowEnvPrefixes: readonly string[];
}

/** 제품이 합친 저장소의 `apps/<제품>` 이면 그 저장소의 루트(`package.json` 에 `workspaces` 가 있는 폴더), 아니면 null. */
export function workspaceRoot(repo: ProductRepo): string | null {
  const root = dirname(dirname(repo.root));
  const file = join(root, 'package.json');
  if (!existsSync(file)) {
    return null;
  }
  return Array.isArray((JSON.parse(readFileSync(file, 'utf8')) as { workspaces?: unknown }).workspaces) ? root : null;
}

/** 저장소 파일의 자리. `.github/` 은 GitHub 이 저장소 루트의 것만 읽으므로 합친 저장소에서는 그 루트에서 찾는다. */
function repoPath(repo: ProductRepo, path: string): string {
  return join(path.startsWith('.github/') ? (workspaceRoot(repo) ?? repo.root) : repo.root, path);
}

/** 저장소 파일을 LF 글로 읽는다. 없으면 null. */
export function readRepoFile(repo: ProductRepo, path: string): string | null {
  const file = repoPath(repo, path);
  return existsSync(file) ? toLf(readFileSync(file, 'utf8')) : null;
}

/** 제품 저장소에 꼭 있어야 하는 파일. */
export const REQUIRED_FILES = [
  'CLAUDE.md',
  'README.md',
  '.gitignore',
  '.gitattributes',
  '.env.example',
  '.github/pull_request_template.md',
  '.claude/rules/claude-md-rules.md',
  'server/package.json',
  'server/.bun-version',
  'server/src/boot/env.template',
  'web/package.json',
  'web/src/styles/ui.css',
] as const;

export function checkFiles(repo: ProductRepo): string[] {
  const out = REQUIRED_FILES.filter((f) => !existsSync(repoPath(repo, f))).map((f) => `${f} 가 없습니다`);
  if (workflows(repo).length === 0) {
    out.push('.github/workflows/ 에 워크플로가 없습니다');
  }
  return out;
}

export function checkRulesDoc(repo: ProductRepo): string[] {
  const got = readRepoFile(repo, '.claude/rules/claude-md-rules.md');
  if (got === null) {
    return [];
  }
  return got === readTemplate('claude-md-rules.md')
    ? []
    : ['.claude/rules/claude-md-rules.md 가 core 틀(product/template/claude-md-rules.md)과 다릅니다. 틀을 그대로 복사합니다'];
}

/** 틀의 줄(빈 줄, # 주석 제외)이 제품 파일에 모두 있는지 본다. */
function missingLines(repo: ProductRepo, path: string, template: string): string[] {
  const got = readRepoFile(repo, path);
  if (got === null) {
    return [];
  }
  const have = new Set(got.split('\n').map((l) => l.trim()));
  return template
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#') && !have.has(l))
    .map((l) => `${path} 에 \`${l}\` 줄이 없습니다`);
}

export function checkGitignore(repo: ProductRepo): string[] {
  return missingLines(repo, '.gitignore', readTemplate('gitignore.txt'));
}

export function checkGitattributes(repo: ProductRepo): string[] {
  return missingLines(repo, '.gitattributes', readTemplate('gitattributes.txt'));
}

/** `## 절` 이름을 비교용으로 줄인다(구두점과 공백을 뺀다: `주의, 남은 일` 과 `주의·남은 일` 을 같게 본다). */
function headingKey(line: string): string {
  return line
    .replace(/^#+/, '')
    .replace(/[\s,.\u00B7]/g, '')
    .trim();
}

function h2(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => /^## /.test(l))
    .map(headingKey);
}

export function checkPrTemplate(repo: ProductRepo): string[] {
  const got = readRepoFile(repo, '.github/pull_request_template.md');
  if (got === null) {
    return [];
  }
  const want = h2(readTemplate('pull_request_template.md'));
  const have = h2(got);
  return JSON.stringify(want) === JSON.stringify(have)
    ? []
    : [`.github/pull_request_template.md 의 절이 틀과 다릅니다(틀: ${want.join(' / ')}, 지금: ${have.join(' / ')})`];
}

function workflows(repo: ProductRepo): string[] {
  const dir = repoPath(repo, '.github/workflows');
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
}

/** CI 가 꼭 돌려야 하는 단계(글 모양). 단계 이름과 순서는 보지 않는다. */
export const CI_STEPS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'bun-version-file: server/.bun-version', pattern: /bun-version-file:\s*(server\/)?\.bun-version/ },
  { label: 'bun install --frozen-lockfile', pattern: /bun install --frozen-lockfile/ },
  { label: 'bun run product:check', pattern: /bun run product:check/ },
  { label: 'bun run lint', pattern: /bun run lint/ },
  { label: 'bun run typecheck', pattern: /bun run typecheck/ },
  { label: 'bun run test (또는 bun test)', pattern: /bun (run )?test\b/ },
  { label: 'bun run build', pattern: /bun run build/ },
];

export function checkCi(repo: ProductRepo): string[] {
  const all = workflows(repo)
    .map((f) => readRepoFile(repo, `.github/workflows/${f}`) ?? '')
    .join('\n');
  if (all === '') {
    return [];
  }
  return CI_STEPS.filter((s) => !s.pattern.test(all)).map((s) => `CI 워크플로에 \`${s.label}\` 단계가 없습니다`);
}

/** `.claude/rules/claude-md-rules.md` 가 금지하는 글자: 가운데점, 긴 대시, 곡선 따옴표, 화살표. */
export const FORBIDDEN_CHARS = /[\u00B7\u2013\u2014\u2018\u2019\u201C\u201D\u2190-\u21FF]/;

/** 지침 파일 한 개의 금지 글자 줄. */
function forbiddenLines(path: string, text: string): string[] {
  return text
    .split('\n')
    .flatMap((line, i) =>
      FORBIDDEN_CHARS.test(line) ? [`${path}:${i + 1} 에 금지 글자(가운데점, 긴 대시, 곡선 따옴표, 화살표)가 있습니다`] : [],
    );
}

/** CLAUDE.md 는 200줄 미만, 표가 아닌 줄 120자 이하, 금지 글자 없음. `.claude/rules/*.md` 는 금지 글자만 본다. */
export function checkClaudeMd(repo: ProductRepo): string[] {
  const out: string[] = [];
  const doc = readRepoFile(repo, 'CLAUDE.md');
  if (doc !== null) {
    const lines = doc.replace(/\n$/, '').split('\n');
    if (lines.length >= 200) {
      out.push(`CLAUDE.md 가 ${lines.length}줄입니다(200줄 미만)`);
    }
    lines.forEach((line, i) => {
      if (!/^\s*\|/.test(line) && [...line].length > 120) {
        out.push(`CLAUDE.md:${i + 1} 이 ${[...line].length}자입니다(표가 아닌 줄은 120자 이하)`);
      }
    });
    out.push(...forbiddenLines('CLAUDE.md', doc));
  }
  const rulesDir = join(repo.root, '.claude/rules');
  if (existsSync(rulesDir)) {
    for (const f of readdirSync(rulesDir).filter((n) => n.endsWith('.md'))) {
      out.push(...forbiddenLines(`.claude/rules/${f}`, readRepoFile(repo, `.claude/rules/${f}`) ?? ''));
    }
  }
  return out;
}
