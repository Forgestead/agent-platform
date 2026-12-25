import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { isMapperXml } from './detect.ts';
import { listFiles } from './files.ts';

/**
 * MyBatis 매퍼 검사. 컴파일로는 드러나지 않고 실행할 때 터지는 것을 본다.
 *
 * - 매퍼 XML 의 문법(닫지 않은 태그, SQL 에 그대로 쓴 `<` 와 `&`)
 * - 한 파일에 같은 `id` 가 둘
 * - 인터페이스 메서드에 맞는 `id` 가 없음. 애너테이션 SQL(`@Select` 등)과 `default`, `static` 메서드는 뺀다.
 *   물려받은 메서드(MyBatis-Plus 의 `BaseMapper`)는 보지 않는다.
 */
export async function checkMappers(root: string): Promise<string[]> {
  const files = await listFiles(root, 16, (p) => (p.endsWith('.xml') || p.endsWith('.java')) && p.includes('src/'));
  const problems: string[] = [];
  /** 네임스페이스 → 정의한 id. 문법이 깨진 XML 이 있으면 짝을 보지 않는다(null). */
  const statements = new Map<string, Set<string> | null>();
  for (const f of files.filter((p) => p.endsWith('.xml'))) {
    const text = await readFile(join(root, f), 'utf8').catch(() => '');
    if (!isMapperXml(text)) {
      continue;
    }
    const scan = scanXml(text);
    const namespace = scan.tags.find((t) => t.name === 'mapper')?.attrs.get('namespace') ?? '';
    if (scan.error !== null) {
      problems.push(`${f}:${scan.error.line} ${scan.error.message}`);
      statements.set(namespace, null);
      continue;
    }
    const known = statements.get(namespace);
    const ids = known === undefined ? new Set<string>() : known;
    const seen = new Set<string>();
    for (const t of scan.tags) {
      const id = t.attrs.get('id');
      if (id === undefined || !STATEMENTS.has(t.name)) {
        continue;
      }
      const key = `${id}|${t.attrs.get('databaseId') ?? ''}`;
      if (seen.has(key)) {
        problems.push(`${f}:${t.line} id가 겹칩니다: ${id}`);
      }
      seen.add(key);
      ids?.add(id);
    }
    statements.set(namespace, ids);
  }
  for (const [namespace, ids] of statements) {
    if (ids === null || namespace === '') {
      continue;
    }
    const suffix = `/${namespace.replaceAll('.', '/')}.java`;
    const source = files.find((p) => `/${p}`.endsWith(suffix));
    if (source === undefined) {
      continue;
    }
    for (const method of mapperMethods(await readFile(join(root, source), 'utf8').catch(() => ''))) {
      if (!ids.has(method)) {
        problems.push(`${source} ${method}()에 맞는 id가 매퍼 XML에 없습니다`);
      }
    }
  }
  return problems;
}

const STATEMENTS = new Set(['select', 'insert', 'update', 'delete']);

interface Tag {
  readonly name: string;
  readonly attrs: ReadonlyMap<string, string>;
  readonly line: number;
}

export interface XmlScan {
  readonly tags: readonly Tag[];
  readonly error: { readonly line: number; readonly message: string } | null;
}

const NAME = /[A-Za-z_:][\w:.-]*/y;
const ATTR = /\s+([A-Za-z_:][\w:.-]*)\s*=\s*("[^"<]*"|'[^'<]*')/y;
const ENTITY = /&(#\d+|#x[0-9a-fA-F]+|[A-Za-z_][\w.-]*);/y;

/** XML 의 짜임만 훑는다: 태그의 짝, 속성, 엔티티. DTD 는 보지 않는다. 첫 오류에서 멈춘다. */
export function scanXml(text: string): XmlScan {
  const tags: Tag[] = [];
  const open: Tag[] = [];
  let line = 1;
  let counted = 0;
  const lineAt = (pos: number): number => {
    for (; counted < pos; counted++) {
      if (text.charCodeAt(counted) === 10) {
        line++;
      }
    }
    return line;
  };
  const match = (re: RegExp, pos: number): RegExpExecArray | null => {
    re.lastIndex = pos;
    return re.exec(text);
  };
  const fail = (pos: number, message: string): XmlScan => ({ tags, error: { line: lineAt(pos), message } });
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '&') {
      const e = match(ENTITY, i);
      if (e === null) {
        return fail(i, '「&」는 「&amp;」로 써야 합니다');
      }
      i += e[0].length;
      continue;
    }
    if (ch !== '<') {
      i++;
      continue;
    }
    const block = BLOCKS.find((b) => text.startsWith(b.start, i));
    if (block !== undefined) {
      const end = text.indexOf(block.end, i + block.start.length);
      if (end < 0) {
        return fail(i, `「${block.start}」이 닫히지 않았습니다`);
      }
      i = end + block.end.length;
      continue;
    }
    if (text.startsWith('<!DOCTYPE', i)) {
      const end = /^<!DOCTYPE[^[>]*(\[[^\]]*\]\s*)?>/.exec(text.slice(i, i + 20_000));
      if (end === null) {
        return fail(i, 'DOCTYPE이 닫히지 않았습니다');
      }
      i += end[0].length;
      continue;
    }
    const closing = text[i + 1] === '/';
    const name = match(NAME, i + (closing ? 2 : 1));
    if (name === null) {
      return fail(i, '「<」는 「&lt;」나 CDATA로 써야 합니다');
    }
    let j = NAME.lastIndex;
    if (closing) {
      const top = open.pop();
      if (top === undefined || top.name !== name[0]) {
        return fail(i, `태그의 짝이 맞지 않습니다: </${name[0]}>${top === undefined ? '' : `(${top.line}번째 줄의 <${top.name}>)`}`);
      }
      const end = /^\s*>/.exec(text.slice(j, j + 200));
      if (end === null) {
        return fail(i, `</${name[0]}>이 닫히지 않았습니다`);
      }
      i = j + end[0].length;
      continue;
    }
    const attrs = new Map<string, string>();
    for (let a = match(ATTR, j); a !== null; a = match(ATTR, j)) {
      const value = a[2]!.slice(1, -1);
      if (attrs.has(a[1]!)) {
        return fail(j, `<${name[0]}>에 속성이 겹칩니다: ${a[1]}`);
      }
      if (/&(?!(#\d+|#x[0-9a-fA-F]+|[A-Za-z_][\w.-]*);)/.test(value)) {
        return fail(j, `<${name[0]}>의 ${a[1]} 속성: 「&」는 「&amp;」로 써야 합니다`);
      }
      attrs.set(a[1]!, value);
      j = ATTR.lastIndex;
    }
    const end = /^\s*(\/?)>/.exec(text.slice(j, j + 2_000));
    if (end === null) {
      return fail(i, `<${name[0]}> 태그를 읽을 수 없습니다(속성의 따옴표, 「<」를 확인하세요)`);
    }
    const tag: Tag = { name: name[0], attrs, line: lineAt(i) };
    tags.push(tag);
    if (end[1] === '') {
      open.push(tag);
    }
    i = j + end[0].length;
  }
  const left = open.pop();
  return left === undefined ? { tags, error: null } : { tags, error: { line: left.line, message: `<${left.name}>이 닫히지 않았습니다` } };
}

const BLOCKS = [
  { start: '<!--', end: '-->' },
  { start: '<![CDATA[', end: ']]>' },
  { start: '<?', end: '?>' },
] as const;

/** 매퍼 인터페이스에서 XML 에 SQL 이 있어야 하는 메서드 이름. */
export function mapperMethods(source: string): string[] {
  const code = dropAnnotationArgs(
    source.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) =>
      m[0] === '/' ? ' ' : '""',
    ),
  );
  const start = /\binterface\s+\w+[^{]*\{/.exec(code);
  if (start === null) {
    return [];
  }
  const out = new Set<string>();
  let depth = 1;
  let segment = '';
  for (let i = start.index + start[0].length; i < code.length && depth > 0; i++) {
    const ch = code[i]!;
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      segment = ''; // 몸통이 있는 메서드(default, static)와 안쪽 타입
    } else if (depth === 1 && ch === ';') {
      const inline = /@(\w+\.)*(Select|Insert|Update|Delete)(Provider)?\b/.test(segment);
      const method = segment.includes('=') ? null : /(\w+)\s*\(/.exec(segment.replace(/@[\w.]+/g, ' '));
      if (!inline && method !== null) {
        out.add(method[1]!);
      }
      segment = '';
    } else if (depth === 1) {
      segment += ch;
    }
  }
  return [...out];
}

/** 애너테이션의 괄호 안을 지운다(`@Select({ … })` 의 중괄호와 `@Param("…")` 의 괄호가 메서드로 읽히지 않게). */
function dropAnnotationArgs(code: string): string {
  const re = /@[\w.]+\s*\(/g;
  let out = '';
  let from = 0;
  for (let m = re.exec(code); m !== null; m = re.exec(code)) {
    let depth = 1;
    let i = re.lastIndex;
    for (; i < code.length && depth > 0; i++) {
      depth += code[i] === '(' ? 1 : code[i] === ')' ? -1 : 0;
    }
    out += `${code.slice(from, re.lastIndex - 1)} `;
    from = i;
    re.lastIndex = i;
  }
  return out + code.slice(from);
}
