/**
 * 단계 문서(md)를 화면에 그릴 덩어리로 읽는다. 서버의 `stageMarkdown` 이 쓰는 꼴만 안다: 제목(#, ##, ###), 목록(- ),
 * 번호 목록(1. ), 표, 인용(> ), 문단. 굵게나 링크 같은 글 안 꾸밈은 없다(서버가 쓰지 않는다).
 * 모르는 꼴은 문단으로 둔다. HTML 을 만들지 않으므로 문서의 글이 화면에서 태그로 읽힐 일이 없다.
 */
export type MdBlock =
  | { readonly type: 'heading'; readonly level: 1 | 2 | 3; readonly text: string }
  | { readonly type: 'list'; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly type: 'table'; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly type: 'quote'; readonly lines: readonly string[] }
  | { readonly type: 'para'; readonly lines: readonly string[] };

const HEADING = /^(#{1,3}) +(.+)$/;
const BULLET = /^- +(.*)$/;
const NUMBERED = /^\d+\. +(.*)$/;
const QUOTE = /^> ?(.*)$/;
const TABLE_ROW = /^\|.*\|$/;
const TABLE_RULE = /^\|(?: *:?-{3,}:? *\|)+$/;

/** 표의 한 줄을 칸으로. 칸 안의 `\|` 는 나누지 않고 글자 `|` 로 돌린다. */
function cells(line: string): string[] {
  return line
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((c) => c.replace(/\\\|/g, '|').trim());
}

export function mdBlocks(md: string): MdBlock[] {
  const lines = md.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trimEnd());
  const out: MdBlock[] = [];
  let i = 0;
  /** `test` 에 맞는 줄이 이어지는 동안 모은다. */
  const run = (test: RegExp): string[] => {
    const got: string[] = [];
    for (; i < lines.length && test.test(lines[i]!); i++) {
      got.push(lines[i]!);
    }
    return got;
  };
  while (i < lines.length) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (line === '') {
      i++;
    } else if (heading !== null) {
      out.push({ type: 'heading', level: heading[1]!.length as 1 | 2 | 3, text: heading[2]! });
      i++;
    } else if (TABLE_ROW.test(line) && TABLE_RULE.test(lines[i + 1] ?? '')) {
      const [head, , ...rows] = run(TABLE_ROW);
      out.push({ type: 'table', head: cells(head!), rows: rows.map(cells) });
    } else if (BULLET.test(line)) {
      out.push({ type: 'list', ordered: false, items: run(BULLET).map((l) => BULLET.exec(l)![1]!) });
    } else if (NUMBERED.test(line)) {
      out.push({ type: 'list', ordered: true, items: run(NUMBERED).map((l) => NUMBERED.exec(l)![1]!) });
    } else if (QUOTE.test(line)) {
      out.push({ type: 'quote', lines: run(QUOTE).map((l) => QUOTE.exec(l)![1]!) });
    } else {
      const para: string[] = [];
      for (; i < lines.length && lines[i] !== '' && !HEADING.test(lines[i]!) && !TABLE_ROW.test(lines[i]!) && !QUOTE.test(lines[i]!); i++) {
        if (para.length > 0 && (BULLET.test(lines[i]!) || NUMBERED.test(lines[i]!))) break;
        para.push(lines[i]!);
      }
      if (para.length === 0) {
        // 표 꼴인데 구분 줄이 없는 줄: 글 그대로 문단으로
        para.push(lines[i++]!);
      }
      out.push({ type: 'para', lines: para });
    }
  }
  return out;
}
