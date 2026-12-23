import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { type ProductRepo, readRepoFile, workspaceRoot } from './checks-repo.ts';
import { readTemplate } from './template.ts';
import { readTokenBlocks, tokenDiffs } from './tokens.ts';

const CORE_PACKAGE = '@forgestead/agent-core';
const CORE_TAG = /^github:forgestead\/agent-core#v(\d+\.\d+\.\d+)$/i;

function readJson(repo: ProductRepo, path: string): Record<string, unknown> | null {
  const text = readRepoFile(repo, path);
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function dep(pkg: Record<string, unknown> | null, name: string): string | undefined {
  for (const field of ['dependencies', 'devDependencies']) {
    const v = (pkg?.[field] as Record<string, string> | undefined)?.[name];
    if (v !== undefined) {
      return v;
    }
  }
  return undefined;
}

/** core 를 태그(`github:Forgestead/agent-core#v<판>`)로만 받고, 그 판이 점검하는 core 와 같은지 본다. 합친 저장소에서는 `workspace:*` 다. */
export function checkCoreDep(repo: ProductRepo): string[] {
  const spec = dep(readJson(repo, 'server/package.json'), CORE_PACKAGE);
  if (spec === undefined) {
    return [`server/package.json 에 ${CORE_PACKAGE} 의존이 없습니다`];
  }
  if (workspaceRoot(repo) !== null) {
    return spec === 'workspace:*' ? [] : [`server/package.json 의 ${CORE_PACKAGE} 가 workspace:* 가 아닙니다: ${spec}`];
  }
  const m = CORE_TAG.exec(spec);
  if (m === null) {
    return [`server/package.json 의 ${CORE_PACKAGE} 가 태그 꼴이 아닙니다: ${spec} (github:Forgestead/agent-core#v<판>)`];
  }
  return m[1] === repo.coreVersion ? [] : [`의존 태그는 v${m[1]} 인데 설치된 core 는 ${repo.coreVersion} 입니다(bun install)`];
}

/** `server/.bun-version` 이 core 와 같고, server, web 의 `@types/bun` 이 같은 번호인지 본다. */
export function checkBunVersion(repo: ProductRepo): string[] {
  const own = readRepoFile(repo, 'server/.bun-version')?.trim();
  if (own === undefined) {
    return [];
  }
  const out: string[] = [];
  if (repo.bunVersion !== null && own !== repo.bunVersion) {
    out.push(`server/.bun-version 이 ${own} 입니다(core: ${repo.bunVersion})`);
  }
  for (const path of ['server/package.json', 'web/package.json']) {
    const types = dep(readJson(repo, path), '@types/bun');
    if (types !== undefined && types !== own) {
      out.push(`${path} 의 @types/bun 이 ${types} 입니다(server/.bun-version: ${own})`);
    }
  }
  return out;
}

/** 모든 제품이 같은 이름으로 쓰는 설정 키(core 부품과 Claude Code 가 읽는다). */
export const COMMON_ENV_KEYS: readonly string[] = [
  'ACCESS_ALLOWED_HOSTS',
  'ACCESS_ALLOWED_ORIGINS',
  'ANTHROPIC_API_KEY',
  'CLAUDE_EXE_COMMAND',
  'FORGESTEAD_PEERS',
  'FORGESTEAD_RUN_DIR',
];

/** `.env.example` 의 키(주석으로 둔 `# KEY=` 도). */
export function envKeys(text: string): string[] {
  const keys = new Set<string>();
  for (const line of text.split('\n')) {
    const m = /^#?\s?([A-Z][A-Z0-9_]*)=/.exec(line);
    if (m?.[1] !== undefined) {
      keys.add(m[1]);
    }
  }
  return [...keys];
}

/** 설정 키는 `<제품>_AGENT_*` 거나 공통 키다. 옛 접두어는 `allowEnvPrefixes` 로 받는다. */
export function checkEnvPrefix(repo: ProductRepo): string[] {
  const text = readRepoFile(repo, '.env.example');
  if (text === null) {
    return [];
  }
  const prefixes = [`${repo.product.toUpperCase()}_AGENT_`, ...repo.allowEnvPrefixes];
  return envKeys(text)
    .filter((k) => !COMMON_ENV_KEYS.includes(k) && !prefixes.some((p) => k.startsWith(p)))
    .map((k) => `.env.example 의 ${k} 가 ${prefixes[0]}* 꼴이 아닙니다`);
}

/** 루트 `.env.example` 과 첫 기동 틀 `server/src/boot/env.template` 이 글자까지 같은지 본다. */
export function checkEnvTemplate(repo: ProductRepo): string[] {
  const example = readRepoFile(repo, '.env.example');
  const template = readRepoFile(repo, 'server/src/boot/env.template');
  if (example === null || template === null) {
    return [];
  }
  return example === template ? [] : ['.env.example 이 server/src/boot/env.template 과 다릅니다(글자까지 같게 둔다)'];
}

/** 화면 앱 `web/src/styles/ui.css` 의 공통 토큰 두 블록이 core 틀(`tokens.css`)의 값을 모두 같게 갖는지 본다. */
export function checkTokens(repo: ProductRepo): string[] {
  const css = readRepoFile(repo, 'web/src/styles/ui.css');
  if (css === null) {
    return [];
  }
  const want = readTokenBlocks(readTemplate('tokens.css'));
  const have = readTokenBlocks(css);
  return [
    ...tokenDiffs(want.dark, have.dark).map((d) => `ui.css :root 의 ${d}`),
    ...tokenDiffs(want.light, have.light).map((d) => `ui.css :root[data-theme="light"] 의 ${d}`),
  ];
}

function tsFiles(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return tsFiles(path);
    }
    return name.endsWith('.ts') ? [path] : [];
  });
}

/**
 * 글에서 오류 상태(4xx, 5xx)로 보내는 JSON 응답 `json({ ... }, 4xx)` 을 찾아 본문 객체 글자에 `result` 가 없는 것의
 * 줄 번호를 돌려준다(`c.json<T>({...}, 400)`, `json({...}, 500)`). 본문이 변수나 함수 호출(`errorBody(...)`)이면
 * 보지 않는다. 문자열 안의 중괄호는 가리지 않는다(어림).
 */
export function errorBodiesWithoutResult(source: string): number[] {
  const lines: number[] = [];
  const re = /\bjson\s*(?:<[^>()]*>)?\(\s*\{/g;
  for (let m = re.exec(source); m !== null; m = re.exec(source)) {
    const open = re.lastIndex - 1;
    const close = matching(source, open);
    if (close < 0) {
      continue;
    }
    const status = /^\s*(?:satisfies\s+[\w.<>[\]|& ]+?)?\s*,\s*([45]\d\d)\b/.exec(source.slice(close + 1));
    if (status === null) {
      continue;
    }
    const body = source.slice(open, close + 1);
    if (!/\bresult\b/.test(body) && !/\.\.\.\s*errorBody\(/.test(body)) {
      lines.push(source.slice(0, m.index).split('\n').length);
    }
  }
  return lines;
}

function matching(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '{') {
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/** HTTP 오류 본문은 `{ ok: false, result }` 다(core 접근 거부와 같은 모양). `server/src/http/` 를 본다. */
export function checkErrorBody(repo: ProductRepo): string[] {
  const dir = join(repo.root, 'server/src/http');
  return tsFiles(dir).flatMap((file) => {
    const rel = relative(repo.root, file).replace(/\\/g, '/');
    return errorBodiesWithoutResult(readRepoFile(repo, rel) ?? '').map(
      (line) => `${rel}:${line} 의 오류 본문에 result 가 없습니다({ ok: false, result: '이유' })`,
    );
  });
}
