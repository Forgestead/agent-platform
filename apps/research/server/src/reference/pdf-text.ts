import { getDocumentProxy } from 'unpdf';

import type { PaperPage } from '../api/research.ts';

/** 글자 조각. `x`, `y` 는 쪽의 왼쪽 아래에서 잰 자리다. */
export interface TextPiece {
  readonly str: string;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly eol: boolean;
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
  const pdf = await getDocumentProxy(bytes);
  try {
    if (pdf.numPages > MAX_PAGES) {
      throw new Error(`쪽이 너무 많습니다(${pdf.numPages}쪽, 최대 ${MAX_PAGES}쪽).`);
    }
    const pages: PaperPage[] = [];
    for (let n = 1; n <= pdf.numPages; n += 1) {
      if (performance.now() - started > MAX_MS) {
        throw new Error(`${pdf.numPages}쪽 가운데 ${n - 1}쪽까지 읽고 시간이 다 됐습니다.`);
      }
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      const pieces = items.flatMap((i) =>
        'str' in i ? [{ str: i.str, x: Number(i.transform[4]), y: Number(i.transform[5]), height: i.height, eol: i.hasEOL }] : [],
      );
      pages.push(pageText(n, pieces));
      page.cleanup();
      // 여러 편을 이어 읽는 동안 다른 요청이 끼어들 틈을 준다
      await Bun.sleep(0);
    }
    if (pages.reduce((sum, p) => sum + p.text.length, 0) < pages.length * SCAN_CHARS) {
      throw new Error('글자 정보가 없는 스캔본입니다.');
    }
    return pages;
  } finally {
    await pdf.loadingTask.destroy();
  }
}

const TABLE = /^(?:table|표)\s*(?:\d+|[IVX]+)\s*(?:[.:]|$)/i;
const MATH = /[\u{1D400}-\u{1D7FF}∑∏∫√∂∇]/gu;
const NUMBERED = /=.*\(\d{1,3}\)$/;

export function pageText(page: number, pieces: readonly TextPiece[]): PaperPage {
  const lines = linesOf(withoutLineNumbers(pieces));
  const text = markdown(lines);
  return {
    page,
    text,
    table: lines.some((l) => TABLE.test(l.text)),
    math: (text.match(MATH)?.length ?? 0) >= 3 || lines.some((l) => NUMBERED.test(l.text)),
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
function markdown(lines: readonly Line[]): string {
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
      last.text =
        /\p{Ll}-$/u.test(last.text) && /^\p{Ll}/u.test(line.text) ? last.text.slice(0, -1) + line.text : `${last.text} ${line.text}`;
    }
    before = line;
  }
  // 큰 글자가 길게 이어지면 제목이 아니라 저자와 소속이다
  return blocks.map((b) => (b.head && b.text.length <= 200 ? `## ${b.text}` : b.text)).join('\n\n');
}

const resized = (before: Line, line: Line) => Math.abs(before.height - line.height) > before.height * 0.1;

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
