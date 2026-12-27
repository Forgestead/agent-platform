import { utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import type { ReferenceTextView } from '../src/api/views.ts';
import { paperText } from '../src/db/schema.ts';
import { extractPages, findQuote, hyphens, pageText, type TextPiece } from '../src/reference/pdf-text.ts';
import { type HttpRig, httpRig } from './support/http.ts';

const LONG = [
  'The scheduler holds an action when the predicted risk is uncertain.',
  'Startup latency of a task is about 25 seconds in the median cell.',
];
const QUOTE = 'Startup latency of a task is about 25 seconds';

let rig: HttpRig;
let p: { readonly id: number; readonly root: string };
beforeEach(async () => {
  rig = httpRig();
  p = await rig.project();
});
afterEach(() => rig.close());

const add = (name: string, lines: readonly string[] = LONG) => rig.s.references.addPdf(p.id, `${name}.pdf`, tinyPdf(lines));

/** 한 줄이 한 조각인 쪽. */
const pieces = (lines: readonly (readonly [string, number?, number?])[]): TextPiece[] =>
  lines.map(([str, x = 50, height = 10], i) => ({ str, x, y: 700 - i * 12, height, eol: true }));

test('쪽 본문: 줄을 문단으로 잇고 하이픈을 풀며, 제목과 표, 수식이 있는 쪽을 가린다', () => {
  const page = pageText(
    3,
    pieces([
      ['2 METHOD', 50, 13],
      ['We hold an action when the pre-'],
      ['dicted risk is uncertain.'],
      ['The threshold differs by action.', 62],
      ['2.1 Cost Model'],
      ['The cost of an action is measured in advance.'],
      ['Table 1: Costs'],
      ['c = d + e (1)'],
    ]),
  );
  expect(page.text.split('\n\n')).toEqual([
    '## 2 METHOD',
    'We hold an action when the predicted risk is uncertain.',
    'The threshold differs by action.',
    '## 2.1 Cost Model',
    'The cost of an action is measured in advance.',
    'Table 1: Costs c = d + e (1)',
  ]);
  expect(page).toMatchObject({ page: 3, table: true, math: true });
  const front = pageText(
    1,
    pieces([
      ['A Safe Remediation Paper', 50, 18],
      ...Array.from({ length: 6 }, () => ['Some Author, Some Institute of Technology, Seoul', 50, 12] as const),
      ...Array.from({ length: 9 }, () => ['The body of this paper is set in a much smaller size.'] as const),
    ]),
  );
  expect(front.text).toStartWith('## A Safe Remediation Paper\n\nSome Author');
  expect(pageText(1, pieces([['As Table 1 shows, nothing changed.']]))).toMatchObject({ table: false, math: false });
});

test('쪽 본문: 줄 끝에서 나뉜 낱말은 그 논문의 다른 자리에서 쓴 꼴로 잇는다', () => {
  const lines = [
    'We measure cold-start latency. A warm start and a restart differ.',
    'The cold-',
    'start case, the warm-',
    'start case, a re-',
    'start and a sched-',
    'uler.',
  ];
  const { text } = pageText(1, pieces(lines.map((l) => [l] as const)), hyphens(lines));
  expect(text).toContain('The cold-start case, the warm-start case, a restart and a scheduler.');
});

test('쪽 본문: 수식 글꼴이 많거나 알아볼 수 없는 글자가 있으면 수식이 있는 쪽이다', () => {
  const [line] = pieces([['when the true class is j']]);
  expect(pageText(1, [line!, { ...line!, str: 'C(i, j) = P(j|x)', math: true }]).math).toBe(true);
  expect(pageText(1, [line!, { ...line!, str: '• • 0.1 ± 0.2 × † ‡ . . . . . . .', math: true }]).math).toBe(false);
  expect(pageText(1, [{ ...line!, str: 'risk \ufffd\ufffd of \u0012' }]).math).toBe(true);
});

test('쪽 본문: 심사용 원고의 줄 번호는 빼고 본문의 수는 둔다', () => {
  const lines = Array.from({ length: 10 }, (_, i) => [
    { str: String(129 + i), x: 21, y: 700 - i * 12, height: 5, eol: false },
    { str: `line ${i} has 25`, x: 60, y: 700 - i * 12, height: 10, eol: true },
  ]).flat();
  const { text } = pageText(1, lines);
  expect(text).not.toContain('130');
  expect(text).toStartWith('line 0 has 25 line 1 has 25');
});

test('인용문 대조: 하이픈과 줄임표, 쪽을 넘는 문장을 찾고, 다른 쪽이면 그 쪽을 알린다. 수가 다르면 찾지 못한다', () => {
  const page = (n: number, text: string) => ({ page: n, text, table: false, math: false });
  const pages = [page(1, 'Errors fell by 30% in the fault window. The gate then'), page(2, 'holds the action until the risk is clear.')];
  expect(findQuote(pages, 'Errors fell by 30% in the fault win-\ndow.', 1)).toEqual({ state: 'FOUND' });
  expect(findQuote(pages, 'Errors fell … in the fault window', 1)).toEqual({ state: 'FOUND' });
  expect(findQuote(pages, 'The gate then holds the action until', 1)).toEqual({ state: 'FOUND' });
  expect(findQuote(pages, 'holds the action until the risk is clear', 1)).toEqual({ state: 'ELSEWHERE', pages: [2] });
  expect(findQuote(pages, 'Errors fell by 80% in the fault window', 1)).toEqual({ state: 'MISSING' });
});

test('PDF 에서 뽑기: 글이 없는 PDF 는 이유와 함께 던진다', async () => {
  const [page] = await extractPages(tinyPdf(LONG));
  expect(page?.text).toContain(QUOTE);
  expect(extractPages(tinyPdf(['x']))).rejects.toThrow('스캔본');
});

test('find_papers: 본문에서 쪽과 함께 찾고, 한 쪽을 읽고, 본문이 없는 문헌은 밝힌다', async () => {
  const a = add('a');
  const scan = add('scan', ['x']);
  const other = await rig.project('other');
  rig.s.references.addPdf(other.id, 'b.pdf', tinyPdf(['Startup latency of another study is a secret of that study.', ...LONG]));
  const texts: string[] = [];
  rig.respond(async (_req, tools) => {
    for (const q of [
      { text: 'startup latencies' },
      { text: 'latency zebra' },
      { text: 'zebra' },
      { text: '"; drop table paper' },
      { referenceId: a.id, page: 1 },
      { referenceId: a.id, page: 9 },
      { referenceId: scan.id, page: 1 },
      { page: 1 },
    ]) {
      const got = await tools.call('mcp__research__find_papers', q);
      texts.push(got.text);
    }
  });
  rig.s.jobs.chat(p.id, '시작 지연은?');
  await rig.idle();
  expect(texts[0]).toContain(`### 참고 문헌 ${a.id} \`${a.key}\` 1쪽`);
  expect(texts[0]).toContain('Startup latency');
  expect(texts[0]).not.toContain('another study');
  expect(texts[0]).toContain(`본문이 없어 찾지 못한 문헌: ${scan.id}`);
  expect(texts[1]).toContain('일부만 있는 쪽');
  expect(texts[2]).toContain('다른 말');
  expect(texts[3]).toContain('보이는 자리 0곳');
  expect(texts[4]).toContain(LONG[0]!);
  expect(texts[5]).toContain('1쪽까지 있다');
  expect(texts[6]).toContain('스캔본');
  expect(texts[7]).toContain('referenceId 와 함께');
});

test('본문 검색: 줄 끝에서 나뉘어 붙은 낱말도 두 낱말로 찾는다', async () => {
  add('a', ['We study latencysensitive services under a sudden burst of traffic.', ...LONG]);
  expect(await rig.s.texts.search(p.id, 'latency sensitive services')).toContain('latencysensitive');
  expect(await rig.s.texts.search(p.id, 'latency sensitive services')).not.toContain('일부만');
});

test('본문은 DB 에만 두고, PDF 가 바뀌면 다시 뽑고, 문헌을 지우면 함께 지운다', async () => {
  const ref = add('a');
  await rig.s.texts.ensure(p.id);
  expect(rig.db.select().from(paperText).all()).toHaveLength(1);
  const file = join(p.root, ref.file!);
  writeFileSync(file, tinyPdf(['A completely different paper about the network partition problem.']));
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  expect(await rig.s.texts.search(p.id, 'startup')).toContain('보이는 자리 0곳');
  expect(await rig.s.texts.search(p.id, 'partition')).toContain('보이는 자리 1곳');
  rig.s.references.remove(ref.id);
  expect(rig.db.select().from(paperText).all()).toHaveLength(0);
});

test('본문 보기와 다운로드: 기록한 인용문이 적은 쪽에 있는지 함께 준다', async () => {
  const ref = add('a');
  const view = await rig.s.texts.view(ref.id, [
    { referenceId: ref.id, quote: QUOTE, page: 1 },
    { referenceId: ref.id, quote: QUOTE.replace('25', '52'), page: 1 },
  ]);
  expect(view.quotes).toEqual({ total: 2, missed: [{ quote: QUOTE.replace('25', '52'), page: 1, foundOn: [] }] });
  expect(rig.s.texts.quoteNote(p.id, [{ referenceId: ref.id, quote: QUOTE, page: 1 }])).toBe('');
  expect(rig.s.texts.quoteNote(p.id, [{ referenceId: ref.id, quote: 'It never says this at all', page: 1 }])).toContain('찾지 못함');
  const got = await rig.json<ReferenceTextView>('GET', `/api/references/${ref.id}/text`);
  expect(got.pages[0]?.text).toContain(QUOTE);
  const md = await rig.call('GET', `/api/references/${ref.id}/text.md`);
  expect(md.headers.get('content-disposition')).toContain(`${ref.key}.md`);
  expect(await md.text()).toContain('**[1쪽]**');
  const scan = add('scan', ['x']);
  expect((await rig.json<ReferenceTextView>('GET', `/api/references/${scan.id}/text`)).note).toContain('스캔본');
  expect((await rig.call('GET', `/api/references/${scan.id}/text.md`)).status).toBe(404);
});
