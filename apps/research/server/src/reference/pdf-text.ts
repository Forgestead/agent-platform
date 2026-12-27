import { getDocumentProxy } from 'unpdf';
import type { PDFPageProxy } from 'unpdf/pdfjs';

import type { PaperPage } from '../api/research.ts';

/** 글자 조각. `x`, `y` 는 쪽의 왼쪽 아래에서 잰 자리다. */
export interface TextPiece {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly eol: boolean;
  /** 수식 글꼴로 찍은 글자. */
  readonly math?: boolean;
}

interface Line {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
}

const MAX_PAGES = 1000;
/** 한 편에 쓰는 시간. 넘으면 그 PDF 는 본문 없이 둔다. */
const MAX_MS = 120_000;
/** 쪽마다 글자가 이보다 적으면 글이 없는 스캔본으로 본다. */
const SCAN_CHARS = 50;

/** PDF 의 본문을 쪽마다 뽑는다. 읽지 못하면 화면에 보일 이유를 담아 던진다. */
export async function extractPages(bytes: Uint8Array): Promise<PaperPage[]> {
  const started = performance.now();
  // 글꼴 이름을 받는다. 수식 글자는 엉뚱한 글자로 뽑히기도 해 글자만 봐서는 가릴 수 없다
  const pdf = await getDocumentProxy(bytes, { fontExtraProperties: true });
  try {
    if (pdf.numPages > MAX_PAGES) {
      throw new Error(`쪽이 너무 많습니다(${pdf.numPages}쪽, 최대 ${MAX_PAGES}쪽).`);
    }
    const drawn: TextPiece[][] = [];
    for (let n = 1; n <= pdf.numPages; n += 1) {
      if (performance.now() - started > MAX_MS) {
        throw new Error(`${pdf.numPages}쪽 가운데 ${n - 1}쪽까지 읽고 시간이 다 됐습니다.`);
      }
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const mathFont = await mathFonts(page);
      drawn.push(
        items.flatMap((i) =>
          'str' in i
            ? [
                {
                  str: i.str,
                  x: Number(i.transform[4]),
                  y: Number(i.transform[5]),
                  height: i.height,
                  eol: i.hasEOL,
                  math: mathFont(i.fontName),
                },
              ]
            : [],
        ),
      );
      page.cleanup();
      // 여러 편을 이어 읽는 동안 다른 요청이 끼어들 틈을 준다
      await Bun.sleep(0);
    }
    const hyphen = hyphens(drawn.flatMap(linesOf).map((l) => l.text));
    const pages = drawn.map((pieces, i) => pageText(i + 1, pieces, hyphen));
    if (pages.reduce((sum, p) => sum + p.text.length, 0) < pages.length * SCAN_CHARS) {
      throw new Error('글자 정보가 없는 스캔본입니다.');
    }
    return pages;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const MATH_FONT = /CMMI|CMSY|CMEX|CMBSY|MSAM|MSBM|EUFM|EUSM|RSFS|MTMI|MTSY|MTEX|MTExtra|TXMI|TXSY|TXEX|TXBSY|PXMI|PXSY|Math|Symbol/i;

/** 그 쪽의 글꼴이 수식 글꼴인지 답하는 함수. 글꼴은 그리기 목록을 만들 때 읽힌다. */
async function mathFonts(page: PDFPageProxy): Promise<(font: string) => boolean> {
  try {
    await page.getOperatorList();
  } catch {
    // 그림이 깨진 쪽도 글은 읽는다
    return () => false;
  }
  return (font) => {
    const loaded: unknown = page.commonObjs.has(font) ? page.commonObjs.get(font) : null;
    const name: unknown = typeof loaded === 'object' && loaded !== null && 'name' in loaded ? loaded.name : null;
    return typeof name === 'string' && MATH_FONT.test(name);
  };
}

/** 줄 끝에서 나뉜 두 조각이 원래 하이픈으로 이은 낱말인가. */
export type Hyphen = (first: string, second: string) => boolean;

/** 그 논문의 다른 자리에서 「cold-start」나 「cold start」로 썼고 「coldstart」로는 쓰지 않았으면 하이픈을 둔다. */
export function hyphens(lines: readonly string[]): Hyphen {
  const words = new Set<string>();
  const apart = new Set<string>();
  for (const line of lines) {
    const found = line.toLowerCase().match(/\p{L}+(?:-\p{L}+)*-?/gu) ?? [];
    found.forEach((w, i) => {
      words.add(w);
      const next = found[i + 1];
      if (next !== undefined && line.toLowerCase().includes(`${w} ${next}`)) {
        apart.add(`${w} ${next}`);
      }
    });
  }
  return (first, second) => {
    const [a, b] = [first.toLowerCase(), second.toLowerCase()];
    return !words.has(a + b) && (words.has(`${a}-${b}`) || apart.has(`${a} ${b}`));
  };
}

const TABLE = /^(?:table|표)\s*(?:\d+|[IVX]+)\s*(?:[.:]|$)/i;
const MATH = /[\u{1D400}-\u{1D7FF}∑∏∫√∂∇]/gu;
/** 글꼴에 글자표가 없어 알아볼 수 없게 뽑힌 글자. */
const BROKEN = /[\u0001-\u0008\u000e-\u001f\u007f-\u009f\ufffd\ue000-\uf8ff]/g;
/** 글머리표, 표의 ±, 그래프 눈금의 점, 저자 표시도 수식 글꼴로 찍기도 해 세지 않는다. */
const MATH_CHARS = 10;
const NUMBERED = /=.*\(\d{1,3}\)$/;

export function pageText(page: number, pieces: readonly TextPiece[], hyphen: Hyphen = () => false): PaperPage {
  const lines = linesOf(withoutLineNumbers(pieces));
  const text = markdown(lines, hyphen);
  const count = (some: readonly TextPiece[], of: RegExp) => some.reduce((n, p) => n + (p.str.match(of)?.length ?? 0), 0);
  return {
    page,
    text,
    table: lines.some((l) => TABLE.test(l.text)),
    math:
      count(pieces, MATH) >= 3 ||
      count(pieces, BROKEN) >= 3 ||
      count(
        pieces.filter((p) => p.math === true),
        /[^\s•∗*.,±×−†‡]/g,
      ) >= MATH_CHARS ||
      lines.some((l) => NUMBERED.test(l.text)),
  };
}

/** 심사용 원고의 줄 번호(여백에 1씩 느는 수)를 뺀다. 두면 문장이 줄마다 끊긴다. */
function withoutLineNumbers(pieces: readonly TextPiece[]): readonly TextPiece[] {
  const numbers = pieces.filter((p) => /^\d{1,4}$/.test(p.str.trim()));
  const margins = new Map<number, TextPiece[]>();
  for (const p of numbers) {
    const right = Math.round((p.x + p.str.trim().length * p.height * 0.5) / 4);
    margins.set(right, [...(margins.get(right) ?? []), p]);
  }
  const drop = new Set(
    [...margins.values()].flatMap((column) => {
      const rising = column.filter((p, i) => i > 0 && Number(p.str) - Number(column[i - 1]?.str) === 1).length;
      return column.length >= 8 && rising >= column.length * 0.8 ? column : [];
    }),
  );
  return drop.size === 0 ? pieces : pieces.filter((p) => !drop.has(p));
}

function linesOf(pieces: readonly TextPiece[]): Line[] {
  const lines: Line[] = [];
  let now: TextPiece[] = [];
  const close = () => {
    const text = clean(now.map((p) => p.str).join(''));
    const seen = now.filter((p) => p.str.trim() !== '');
    const first = seen[0];
    if (text !== '' && first !== undefined) {
      const tall = seen.reduce((a, b) => (b.str.length > a.str.length ? b : a));
      lines.push({ text, x: first.x, y: first.y, height: tall.height });
    }
    now = [];
  };
  for (const p of pieces) {
    now.push(p);
    if (p.eol) {
      close();
    }
  }
  close();
  return lines;
}

const LIGATURES: Readonly<Record<string, string>> = { ﬀ: 'ff', ﬁ: 'fi', ﬂ: 'fl', ﬃ: 'ffi', ﬄ: 'ffl', ﬅ: 'st', ﬆ: 'st' };
const clean = (text: string) =>
  text
    .replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c] ?? c)

    .replace(/[\u0000-\u001f\u00ad]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** 본문과 크기가 같은 절 제목(「3.3 Borglet」). */
const SECTION = /^\d+(?:\.\d+){1,3}\.?\s+\p{Lu}[^.]{2,80}$/u;

/** 줄을 문단으로 잇고, 본문보다 큰 짧은 줄은 제목으로 적는다. */
function markdown(lines: readonly Line[], hyphen: Hyphen): string {
  const body = bodyHeight(lines);
  const blocks: { text: string; head: boolean }[] = [];
  let before: Line | null = null;
  for (const line of lines) {
    const head = (line.height > body * 1.07 && line.text.length <= 150 && /\p{L}{2}/u.test(line.text)) || SECTION.test(line.text);
    const last = blocks.at(-1);
    if (
      last === undefined ||
      before === null ||
      last.head !== head ||
      (head ? resized(before, line) : startsParagraph(before, line, body))
    ) {
      blocks.push({ text: line.text, head });
    } else {
      last.text = join(last.text, line.text, hyphen);
    }
    before = line;
  }
  // 큰 글자가 길게 이어지면 제목이 아니라 저자와 소속이다
  return blocks.map((b) => (b.head && b.text.length <= 200 ? `## ${b.text}` : b.text)).join('\n\n');
}

const resized = (before: Line, line: Line) => Math.abs(before.height - line.height) > before.height * 0.1;

function join(before: string, after: string, hyphen: Hyphen): string {
  const first = /[\p{L}-]*\p{Ll}(?=-$)/u.exec(before)?.[0];
  const second = /^\p{Ll}\p{L}*/u.exec(after)?.[0];
  if (first === undefined || second === undefined) {
    return `${before} ${after}`;
  }
  return (hyphen(first, second) ? before : before.slice(0, -1)) + after;
}

function startsParagraph(before: Line, line: Line, body: number): boolean {
  const down = before.y - line.y;
  const ended = /[.!?:。)\]”"]$/.test(before.text);
  const indented = line.x - before.x > body * 0.5 && line.x - before.x < body * 4;
  return down > body * 2 || (ended && indented) || TABLE.test(line.text) || /^[•▪◦]/.test(line.text);
}

/** 본문 글자의 크기: 글자 수가 가장 많은 높이. */
function bodyHeight(lines: readonly Line[]): number {
  const chars = new Map<number, number>();
  for (const l of lines) {
    const h = Math.round(l.height * 2) / 2;
    chars.set(h, (chars.get(h) ?? 0) + l.text.length);
  }
  return [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
}

/** 줄바꿈, 하이픈, 따옴표, 합자의 차이를 없앤 글. 문장이 그대로 있는지 볼 때만 쓴다. */
const bare = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%.<>=+/]/gu, '');

export type QuotePlace = { readonly state: 'FOUND' | 'MISSING' } | { readonly state: 'ELSEWHERE'; readonly pages: readonly number[] };

/** 인용문이 적힌 쪽에 그대로 있는가. 다음 쪽으로 넘어가는 문장과, 가운데를 줄임표로 뺀 문장도 찾는다. */
export function findQuote(pages: readonly PaperPage[], quote: string, page: number | null): QuotePlace {
  const parts = quote
    .split(/\[?(?:…|\.{3,})\]?/)
    .map(bare)
    .filter((p) => p.length >= 8);
  const texts = pages.map((p) => bare(p.text));
  const at = pages.flatMap((p, i) => {
    const here = texts[i] ?? '';
    // 다음 쪽만의 문장은 그 쪽 것이다. 이 쪽에서 시작한 것만 본다
    const joined = here + (texts[i + 1] ?? '');
    return parts.length > 0 &&
      parts.every((x) => joined.includes(x)) &&
      (parts[0] ?? '') !== '' &&
      joined.indexOf(parts[0] ?? '') < here.length
      ? [p.page]
      : [];
  });
  if (at.length === 0) {
    return { state: 'MISSING' };
  }
  return page === null || at.includes(page) ? { state: 'FOUND' } : { state: 'ELSEWHERE', pages: at };
}
