import { createHash } from 'node:crypto';

/**
 * 원고(마크다운, LaTeX)를 문장으로 나눈다. 표는 줄마다 하나로 본다(표의 수도 근거가 있어야 한다). 코드, 수식, 주석, 참고문헌 목록은 뺀다.
 */
export interface Sentence {
  readonly path: string;
  readonly line: number;
  readonly section: string;
  readonly text: string;
  readonly digest: string;
}
export interface PaperFile {
  readonly path: string;
  readonly text: string;
}

const PAPER_FILE = /\.(md|markdown|tex)$/i;
const NOT_PAPER = /(^|\/)(README|CLAUDE|AGENTS|CHANGELOG)\.md$/i;

export function isPaperText(path: string): boolean {
  return PAPER_FILE.test(path) && !NOT_PAPER.test(path);
}

const REFERENCES = /^(?:[\dIVXⅠ-Ⅻ]+\.?\s*)?(?:참고\s*문헌|references|bibliography)\s*$/i;
/** 앞 문장을 가리켜 시작하는 문장. 앞 문장이 바뀌면 뜻도 바뀐다. */
const POINTS_BACK =
  /^(?:이는|이것|이러한|이런|이로|이때|이에|이를|이\s|그\s|그러나|하지만|반면|따라서|또한|즉|해당|위의?\s|this|these|those|it|they|such|however|thus|therefore|hence)/i;
const ABBREVIATION = /(?:\b(?:et al|e\.g|i\.e|cf|vs|etc|Fig|Figs|Eq|Eqs|Sec|Tab|Ref|Refs|No|Dr|Prof|resp|approx)|\b[A-Z])\.$/;
/** 그림과 표의 번호(`그림 1. 비용`). */
const CAPTION = /^(?:그림|표|알고리즘|Figure|Fig\.|Table|Algorithm)\s*\d+\.$/i;
const HAS_WORD = /\p{L}{2,}/u;

export function sentencesOf(file: PaperFile): Sentence[] {
  const blocks = /\.tex$/i.test(file.path) ? texBlocks(file.text) : markdownBlocks(file.text);
  let before = '';
  return blocks.flatMap((b) =>
    split(b).map(({ text, line }) => {
      const digest = createHash('sha256')
        .update(POINTS_BACK.test(text) ? `${before}\n${text}` : text)
        .digest('hex')
        .slice(0, 24);
      before = text;
      return { path: file.path, line, section: b.section, text, digest };
    }),
  );
}

/** 원고 전체의 지문. 그림이나 표 파일이 아니라 글이 같은지 본다. */
export function manuscriptDigest(files: readonly PaperFile[]): string {
  const hash = createHash('sha256');
  for (const f of files) {
    hash.update(`${f.path}\0${f.text}\0`);
  }
  return hash.digest('hex').slice(0, 24);
}

interface Block {
  readonly section: string;
  readonly lines: readonly { readonly line: number; readonly text: string }[];
  /** 표의 한 줄. 더 나누지 않는다. */
  readonly whole: boolean;
}

function split(b: Block): { text: string; line: number }[] {
  const starts: { at: number; line: number }[] = [];
  let all = '';
  for (const l of b.lines) {
    const text = l.text.replace(/\s+/g, ' ').trim();
    if (text !== '') {
      all += all === '' ? '' : ' ';
      starts.push({ at: all.length, line: l.line });
      all += text;
    }
  }
  const lineAt = (at: number) => starts.findLast((s) => s.at <= at)?.line ?? b.lines[0]?.line ?? 1;
  const out: { text: string; line: number }[] = [];
  const push = (from: number, to: number) => {
    const text = all.slice(from, to).trim();
    if (HAS_WORD.test(text)) {
      out.push({ text, line: lineAt(from) });
    }
  };
  if (b.whole) {
    push(0, all.length);
    return out;
  }
  let from = 0;
  for (const m of all.matchAll(/[.!?。]["'”’)\]*_]*\s+/g)) {
    const end = m.index + m[0].length;
    const upTo = all.slice(from, m.index + 1);
    if (ABBREVIATION.test(upTo) || CAPTION.test(upTo.trim()) || /^[\p{Ll}\d]/u.test(all.slice(end)) || /^\(?\d+\.$/.test(upTo.trim())) {
      continue;
    }
    push(from, end);
    from = end;
  }
  push(from, all.length);
  return out;
}

/** 줄을 모아 문단으로 만든다. */
class Blocks {
  readonly out: Block[] = [];
  section = '';
  #lines: { line: number; text: string }[] = [];

  add(line: number, text: string): void {
    this.#lines.push({ line, text });
  }
  end(): void {
    if (this.#lines.length > 0) {
      this.out.push({ section: this.section, lines: this.#lines, whole: false });
      this.#lines = [];
    }
  }
  row(line: number, cells: readonly string[], head: readonly string[]): void {
    this.end();
    const text = cells.map((c, i) => (head[i] === undefined || head[i] === '' ? c : `${head[i]}: ${c}`)).join(' | ');
    this.out.push({ section: this.section, lines: [{ line, text }], whole: true });
  }
}

function markdownBlocks(source: string): Block[] {
  const b = new Blocks();
  // 주석은 줄 수를 지키며 지운다
  const lines = source.replace(/<!--[\s\S]*?-->/g, blankLines).split(/\r?\n/);
  let fence: string | null = null;
  let head: string[] | null = null;
  let skip = false;
  let i = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1);
    i = end < 0 ? 0 : end + 1;
  }
  for (; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const line = raw.trim();
    const mark = /^(```|~~~|\$\$)/.exec(line)?.[1];
    if (fence !== null) {
      fence = line.endsWith(fence) ? null : fence;
      continue;
    }
    if (mark !== undefined) {
      b.end();
      fence = mark === '$$' && line.length > 2 && line.endsWith('$$') ? null : mark;
      continue;
    }
    const title = /^#{1,6}\s+(.*?)\s*#*$/.exec(line)?.[1];
    if (title !== undefined) {
      b.end();
      b.section = title;
      skip = REFERENCES.test(title);
      continue;
    }
    if (skip) {
      continue;
    }
    if (line.startsWith('|')) {
      const cells = line
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.every((c) => /^:?-+:?$/.test(c))) {
        continue;
      }
      if (head === null) {
        head = cells;
      } else {
        b.row(i + 1, cells, head);
      }
      continue;
    }
    head = null;
    if (line === '' || /^([-*_]\s*){3,}$/.test(line)) {
      b.end();
      continue;
    }
    const item = /^(?:>\s*)*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item !== null) {
      b.end();
    }
    b.add(i + 1, plainMarkdown(item?.[1] ?? line.replace(/^(?:>\s*)+/, '')));
  }
  b.end();
  return b.out;
}

const plainMarkdown = (text: string) =>
  text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '');

const blankLines = (text: string) => text.replace(/[^\n]/g, '');
const TEX_SKIP =
  'equation|align|gather|multline|eqnarray|displaymath|verbatim|lstlisting|minted|tikzpicture|thebibliography|algorithmic|filecontents';
const TEX_ONLY =
  /\\(?:label|includegraphics|centering|usepackage|documentclass|bibliographystyle|bibliography|input|include|vspace|hspace|maketitle|newcommand|renewcommand|setlength|toprule|midrule|bottomrule|hline|cline|cmidrule|noindent|item|small|footnotesize|pagestyle|thispagestyle|markboth)\b\*?(?:\([^)]*\))?(?:\[[^\]]*\])*(?:\{[^{}]*\})*/g;

function texBlocks(source: string): Block[] {
  const b = new Blocks();
  const body = /\\begin\{document\}/.exec(source);
  const start = body === null ? 0 : body.index + body[0].length;
  const text = `${blankLines(source.slice(0, start))}${source.slice(start)}`
    .replace(/\\end\{document\}[\s\S]*$/, '')
    .replace(/(?<!\\)%.*$/gm, '')
    .replace(new RegExp(`\\\\begin\\{(${TEX_SKIP})(\\*?)\\}[\\s\\S]*?\\\\end\\{\\1\\2\\}`, 'g'), blankLines)
    .replace(/\\\[[\s\S]*?\\\]/g, blankLines);
  let table = false;
  let head: string[] | null = null;
  let row = '';
  let rowLine = 0;
  text.split(/\r?\n/).forEach((raw, i) => {
    let line = raw.trim();
    const title = /\\(?:chapter|(?:sub){0,2}section|paragraph)\*?(?:\[[^\]]*\])?\{((?:[^{}]|\{[^{}]*\})*)\}/.exec(line);
    if (title !== null) {
      b.end();
      b.section = plainTex(title[1] ?? '');
      line = line.replace(title[0], '').trim();
    }
    if (/\\begin\{tabular|\\begin\{longtable|\\begin\{tabularx/.test(line)) {
      b.end();
      table = true;
      head = null;
      row = '';
      return;
    }
    if (table) {
      if (/\\end\{(?:tabular|longtable|tabularx)/.test(line)) {
        table = false;
        return;
      }
      const bare = line.replace(TEX_ONLY, '').trim();
      rowLine = row === '' ? i + 1 : rowLine;
      row = `${row} ${bare}`.trim();
      if (!/\\\\/.test(bare)) {
        return;
      }
      const cells = row
        .replace(/\\\\.*$/, '')
        .split(/(?<!\\)&/)
        .map(plainTex);
      row = '';
      if (head === null) {
        head = cells;
      } else {
        b.row(rowLine, cells, head);
      }
      return;
    }
    if (/\\item\b|\\caption|\\begin\{|\\end\{/.test(line)) {
      b.end();
    }
    const plain = plainTex(line.replace(/\\(?:begin|end)\{[^}]*\}(?:\[[^\]]*\])*/g, '').replace(TEX_ONLY, ''));
    if (plain === '') {
      if (raw.trim() === '') {
        b.end();
      }
    } else {
      b.add(i + 1, plain);
    }
  });
  b.end();
  return b.out;
}

/** 글자 모양 명령을 벗긴다. 인용 명령(`\cite`)은 그대로 둔다. */
function plainTex(text: string): string {
  let out = text;
  for (let i = 0; i < 3; i++) {
    out = out.replace(/\\(?:textbf|textit|emph|texttt|textrm|textsc|underline|mbox|caption|footnote|title|abstract)\{([^{}]*)\}/g, '$1');
  }
  return out
    .replace(/~/g, ' ')
    .replace(/\\([%&$#_])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 문장이 인용한 키. `\cite{a,b}` 와 `[@a; @b]`. 번호로 적은 인용(`[3]`)은 {@link citesNumber} 로 본다. */
export function citeKeys(text: string): string[] {
  const keys = [
    ...[...text.matchAll(/\\[a-zA-Z]*cite[a-zA-Z]*\*?(?:\[[^\]]*\])*\{([^}]*)\}/g)].flatMap((m) => (m[1] ?? '').split(',')),
    ...[...text.matchAll(/(?<![\w.])@([\p{L}\d][\p{L}\d_:.+-]*[\p{L}\d])/gu)].map((m) => m[1] ?? ''),
  ];
  return [...new Set(keys.map((k) => k.trim()).filter((k) => k !== ''))];
}

const NUMBER_CITE = /\[\d+(?:\s*[,–-]\s*\d+)*\]/g;

export function citesNumber(text: string): boolean {
  return text.search(NUMBER_CITE) >= 0;
}

/** 근거가 있어야 하는 수. 인용 번호, 그림과 표 번호, ID(H2, A5), 연도는 뺀다. */
export function claimNumbers(text: string): string[] {
  const bare = text
    .replace(/\\[a-zA-Z]*(?:cite|ref)[a-zA-Z]*\*?(?:\[[^\]]*\])*\{[^}]*\}/g, ' ')
    .replace(NUMBER_CITE, ' ')
    .replace(/(?:그림|표|식|부록|알고리즘|Figs?\.?|Figure|Table|Eqs?\.?|Equation|Section|Sec\.?|Algorithm)\s*\(?\d+(?:[.-]\d+)*\)?/gi, ' ')
    .replace(/\d+(?:\.\d+)*\s*(?:절|장)(?=[에의은는을과와,.)]|\s|$)/g, ' ')
    .replace(/[A-Za-z_][A-Za-z_-]*\d+(?:[.-]\d+)*/g, ' ')
    .replace(/(?<![\d.])(?:19|20)\d\d(?![\d.,%])\s*년?/g, ' ');
  return [...new Set([...bare.matchAll(/\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, '')))];
}
