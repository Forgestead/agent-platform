import { lstat, readdir } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';

import { realPath } from '@forgestead/agent-core/platform/real-path.ts';

import { isPcPath, pcDocFolder, repoDocPath } from './doc-paths.ts';

/** Markdown 문서의 인덱스(경로, 제목, 설명, 소제목)를 만든다. 문서에 적힌 글만 쓰고 LLM 을 부르지 않는다. */

export const DOCS_MAX = 2_000;
const FILE_BYTES_MAX = 1_000_000;
const DEPTH_MAX = 12;
const TITLE_MAX = 200;
const HEADINGS_MAX = 500;
const MARKDOWN = /\.(md|mdx|markdown)$/i;
const SKIP_DIRS = new Set(['.git', 'node_modules']);

export interface DocSummary {
  readonly title: string | null;
  readonly description: string | null;
  readonly headings: readonly string[];
}

export interface DocIndex {
  /** 인덱스 파일에 쓸 글. 문서마다 한 줄이라 Grep 결과에 경로가 함께 나온다. */
  readonly text: string;
  readonly count: number;
  /** 찾은 문서가 상한을 넘어 일부만 실었다. */
  readonly truncated: boolean;
  /** 찾지 못했거나 열 수 없는 경로. */
  readonly missing: readonly string[];
  /** 문서가 있는 PC 폴더(실제 경로). 세션에 읽기로 연다. */
  readonly pcDirs: readonly string[];
}

const clean = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
};

/** 머리글(front matter)의 title, description 과 제목들. 코드 블록 안의 `#` 은 제목이 아니다. */
export function summarize(markdown: string): DocSummary {
  let body = markdown.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const meta: Record<string, string> = {};
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(body);
  if (front !== null) {
    body = body.slice(front[0].length);
    for (const m of front[1]!.matchAll(/^(title|description):[ \t]*(?:[>|][-+]?[ \t]*\n((?:[ \t]+.*(?:\n|$))+)|(.+))/gm)) {
      meta[m[1]!] = (m[2] ?? m[3] ?? '').trim().replace(/^(["'])(.*)\1$/s, '$2');
    }
  }
  const found: { level: number; text: string }[] = [];
  let fence: string | null = null;
  for (const line of body.split('\n')) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark !== null) {
      if (fence === null) {
        fence = mark[1]!;
      } else if (mark[1]![0] === fence[0] && mark[1]!.length >= fence.length && mark[2]!.trim() === '') {
        fence = null;
      }
      continue;
    }
    const h = fence === null ? /^ {0,3}(#{1,3})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line) : null;
    if (h !== null) {
      found.push({ level: h[1]!.length, text: h[2]! });
    }
  }
  const first = found.findIndex((h) => h.level === 1);
  const rest = found.filter((_, i) => i !== first);
  const upper = rest.filter((h) => h.level <= 2);
  return {
    title: meta.title || (first < 0 ? null : found[first]!.text),
    description: meta.description || null,
    headings: (upper.length > 0 ? upper : rest).map((h) => h.text),
  };
}

/** `extra`: 함께 실을 Markdown 파일(절대 경로). */
export async function buildDocIndex(worktree: string, paths: readonly string[], extra: readonly string[] = []): Promise<DocIndex> {
  const missing: string[] = [];
  const pcDirs: string[] = [];
  /** 실제 파일 경로 → 인덱스에 적을 경로 */
  const files = new Map<string, string>();
  for (const file of extra) {
    files.set(file, file.replaceAll('\\', '/'));
  }
  const root = realPath(worktree);
  for (const path of paths) {
    try {
      const pc = isPcPath(path);
      const start = pc ? pcDocFolder(path) : realPath(join(root, repoDocPath(path) ?? '.git'));
      if (!pc && start !== root && !start.startsWith(root + sep)) {
        throw new Error('저장소 밖을 가리키는 링크');
      }
      const before = files.size;
      await collect(start, DEPTH_MAX, (file) => {
        if (files.size <= DOCS_MAX && !files.has(file)) {
          files.set(file, (pc ? file : relative(root, file)).replaceAll('\\', '/'));
        }
        return files.size <= DOCS_MAX;
      });
      if (pc && files.size > before) {
        pcDirs.push(start);
      }
    } catch {
      missing.push(path);
    }
  }
  const entries = [...files].slice(0, DOCS_MAX);
  const lines: string[] = [];
  for (const [file, shown] of entries) {
    let doc: DocSummary;
    try {
      doc = summarize(await Bun.file(file).slice(0, FILE_BYTES_MAX).text());
    } catch {
      continue; // 훑는 사이 지워졌거나 읽을 수 없다
    }
    const parts = [shown, clean(doc.title ?? basename(file), TITLE_MAX)];
    if (doc.description !== null) {
      parts.push(clean(doc.description, HEADINGS_MAX));
    }
    if (doc.headings.length > 0) {
      parts.push(`소제목: ${clean(doc.headings.join(' / '), HEADINGS_MAX)}`);
    }
    lines.push(`- ${parts.join(' | ')}`);
  }
  const truncated = files.size > DOCS_MAX;
  const head = `# 참고 문서 인덱스\n\n경로 | 제목 | 설명 | 소제목. 상대 경로는 작업 디렉터리 기준이다.${truncated ? ` 문서가 많아 ${DOCS_MAX}개만 실었다.` : ''}\n\n`;
  return { text: `${head}${lines.join('\n')}\n`, count: lines.length, truncated, missing, pcDirs };
}

/** 폴더 아래의 Markdown 파일을 이름순으로. 링크는 따라가지 않는다. `add` 가 false 를 돌려주면 멈춘다. */
async function collect(path: string, depth: number, add: (file: string) => boolean): Promise<boolean> {
  const stat = await lstat(path);
  if (stat.isFile()) {
    return !MARKDOWN.test(path) || add(path);
  }
  const entries = (await readdir(path, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const e of entries) {
    const child = join(path, e.name);
    if (e.isFile() && MARKDOWN.test(e.name)) {
      if (!add(child)) {
        return false;
      }
    } else if (e.isDirectory() && depth > 0 && !SKIP_DIRS.has(e.name)) {
      try {
        if (!(await collect(child, depth - 1, add))) {
          return false;
        }
      } catch {
        // 열 수 없는 하위 폴더는 건너뛴다
      }
    }
  }
  return true;
}
