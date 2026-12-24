import { deflateSync } from 'node:zlib';

import { expect, test } from 'bun:test';

import type { AgentUseRow } from '../src/db/schema.ts';
import { sentencesOf } from '../src/paper/manuscript.ts';
import { aiUse } from '../src/submission/ai-use.ts';
import { abstractsOf, identityClues, imageSize, measure, pdfPages } from '../src/submission/measure.ts';
import { daysBetween, dueNotice, isDay, schedule } from '../src/submission/schedule.ts';
import { NO_LIMITS } from '../src/submission/submission-store.ts';

const bytes = (text: string) => new Uint8Array(Buffer.from(text, 'latin1'));
const stream = (dict: string, body: Buffer) =>
  `5 0 obj\n<< ${dict} /Length ${body.length} >>\nstream\n${body.toString('latin1')}\nendstream\nendobj\n`;
const png = (width: number, height: number) => {
  const b = Buffer.alloc(32);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return new Uint8Array(b);
};
const jpeg = (width: number, height: number) => {
  const b = Buffer.alloc(40);
  b.writeUInt16BE(0xffd8, 0);
  b.writeUInt16BE(0xffe0, 2);
  b.writeUInt16BE(6, 4);
  b.writeUInt16BE(0xffc0, 10);
  b.writeUInt16BE(17, 12);
  b.writeUInt16BE(height, 15);
  b.writeUInt16BE(width, 17);
  return new Uint8Array(b);
};

test('PDF 쪽수: 풀린 객체와 압축한 객체 묶음을 세고, 본문 글자는 세지 않는다', () => {
  const plain =
    '%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type/Page/Parent 1 0 R >> endobj\n';
  expect(pdfPages(bytes(plain))).toBe(2);
  const packed = deflateSync(Buffer.from('<< /Type /Page >> << /Type /Page >> << /Type /Pages >>'));
  expect(pdfPages(bytes(`%PDF-1.5\n${stream('/Type /ObjStm /Filter /FlateDecode', packed)}`))).toBe(2);
  expect(pdfPages(bytes(`${plain}${stream('/Filter /None', Buffer.from('( /Type /Page )'))}`))).toBe(2);
  expect(pdfPages(bytes('%PDF-1.4\n'))).toBeNull();
  expect(pdfPages(bytes('그림'))).toBeNull();
});

test('그림의 픽셀 크기와 초록, 저자가 드러나는 자리', () => {
  expect(imageSize(png(640, 480))).toEqual({ width: 640, height: 480 });
  expect(imageSize(jpeg(1200, 800))).toEqual({ width: 1200, height: 800 });
  expect(imageSize(bytes('<svg/>'))).toBeNull();
  expect(
    abstractsOf({
      path: 'a.md',
      text: '# 제목\n## 요 약\n정책을 비교한다. 비용이 준다.\n## Abstract\nWe compare policies.\n## 서론\n본문.\n',
    }),
  ).toEqual(['정책을 비교한다. 비용이 준다.', 'We compare policies.']);
  expect(abstractsOf({ path: 'a.tex', text: '\\begin{abstract}\nWe compare. % 메모\nIt works.\n\\end{abstract}\n' })).toEqual([
    'We compare. It works.',
  ]);
  expect(
    identityClues([
      { path: 'a.md', text: '# 제목\nkim@example.org\n코드는 https://github.com/kim/repo 에 있다.\n## 감사의 글\n고맙습니다.\n' },
    ]),
  ).toEqual(['a.md 2행: 이메일 주소', 'a.md 3행: 코드 저장소 주소', 'a.md 4행: 감사의 글']);
});

test('규정과 견준 결과: 넘으면 맞지 않음, 규정이 없으면 참고, 재지 못하면 확인 필요', () => {
  const parts = {
    texts: [{ path: 'paper/main.md', text: '## 초록\n하나 둘 셋 넷.\n## 서론\n글을 쓴다. kim@example.org\n' }],
    pdfs: [
      { path: 'paper/main.pdf', bytes: bytes('%PDF-1.4\n<< /Type /Page >> << /Type /Page >> << /Type /Page >>') },
      { path: 'paper/fig1.pdf', bytes: bytes('%PDF-1.4\n<< /Type /Page >>') },
    ],
    images: [{ path: 'paper/a.png', bytes: png(500, 300) }],
  };
  const of = (list: ReturnType<typeof measure>, label: string) => list.find((c) => c.label.startsWith(label));
  const strict = measure(parts, { maxPages: 2, maxWords: 100, abstractWords: 200, abstractChars: 4, anonymous: true });
  expect(of(strict, '쪽수(paper/main.pdf)')).toMatchObject({ state: 'bad', note: '3쪽, 규정은 2쪽까지' });
  expect(strict.some((c) => c.label.includes('fig1'))).toBe(false);
  expect(of(strict, '본문 단어 수')?.state).toBe('ok');
  expect(of(strict, '초록 글자 수')?.state).toBe('bad');
  expect(of(strict, '그림 해상도')).toMatchObject({ state: 'warn' });
  expect(of(strict, '저자 정보')).toMatchObject({ state: 'bad' });
  const loose = measure({ ...parts, pdfs: [] }, NO_LIMITS);
  expect(of(loose, '쪽수')?.state).toBe('info');
  expect(of(loose, '저자 정보')).toBeUndefined();
  expect(loose.every((c) => c.state !== 'bad')).toBe(true);
  expect(of(measure({ ...parts, pdfs: [] }, { ...NO_LIMITS, maxPages: 2 }), '쪽수')?.state).toBe('warn');
});

test('일정: 마감에서 거꾸로 놓고, 기간이 짧으면 같은 비율로 줄인다', () => {
  const far = schedule({ deadline: '2027-03-01', start: '2026-12-25', today: '2027-02-10', done: new Set(['claims']) });
  expect(far.map((s) => [s.id, s.by])).toEqual([
    ['claims', '2027-02-01'],
    ['draft', '2027-02-08'],
    ['trace', '2027-02-15'],
    ['review', '2027-02-19'],
    ['freeze', '2027-02-24'],
    ['form', '2027-02-26'],
    ['submit', '2027-02-28'],
  ]);
  expect(far.filter((s) => s.late).map((s) => s.id)).toEqual(['draft']);
  const near = schedule({ deadline: '2027-01-08', start: '2026-12-25', today: '2026-12-25', done: new Set() });
  expect(near[0]?.by).toBe('2026-12-25');
  expect(near.map((s) => s.by)).toEqual([...near.map((s) => s.by)].sort());
  expect(near.some((s) => s.late)).toBe(false);
  expect(schedule({ deadline: '2026-12-20', start: '2026-12-25', today: '2026-12-25', done: new Set() })[0]?.by).toBe('2026-12-20');
  expect(daysBetween('2026-12-25', '2027-01-08')).toBe(14);
  expect([20, 14, 8, 7, 2, 1, 0].map((d) => dueNotice(`2027-02-${String(1 + d).padStart(2, '0')}`, '2027-02-01'))).toEqual([
    null,
    14,
    14,
    7,
    3,
    1,
    0,
  ]);
  expect(dueNotice('2027-01-31', '2027-02-01')).toBeNull();
  expect([isDay('2027-02-28'), isDay('2027-02-30'), isDay('내일')]).toEqual([true, false, false]);
});

test('AI 활용: 모델마다 한 일과, 절마다 에이전트가 쓴 문장을 세어 고지 초안을 만든다', () => {
  const at = new Date('2026-12-25T00:00:00Z');
  const use = (name: string, model: string, runs: number): AgentUseRow => ({
    id: 0,
    projectId: 1,
    use: name,
    model,
    runs,
    firstAt: at,
    lastAt: at,
  });
  const sentences = sentencesOf({
    path: 'a.md',
    text: '## 1. 서론\n첫 문장이다. 둘째 문장이다.\n## 2. 결과\n셋째 문장이다. 넷째 문장이다. 다섯째 문장이다.\n## 3. 결론\n끝 문장이다.\n',
  });
  const byAgent = new Set([sentences[0], sentences[1], sentences[2]].map((s) => s?.digest ?? ''));
  const v = aiUse({
    versionNo: 1,
    uses: [use('writer', 'claude-a', 2), use('COMPARE', 'claude-b', 5), use('SEARCH', 'claude-b', 1)],
    sentences,
    byAgent,
  });
  expect(v.models).toEqual([
    { model: 'claude-b', uses: ['문헌 조사'], runs: 6 },
    { model: 'claude-a', uses: ['원고 작성'], runs: 2 },
  ]);
  expect(v.sections.map((s) => [s.section, s.byAgent, s.total])).toEqual([
    ['1. 서론', 2, 2],
    ['2. 결과', 1, 3],
    ['3. 결론', 0, 1],
  ]);
  expect(v.drafts.ko).toContain('「서론」 절은 문장의 절반 이상');
  expect(v.drafts.ko).toContain('「결과」 절은 일부');
  expect(v.drafts.ko).not.toContain('결론');
  expect(v.drafts.ko).toContain('[저자가');
  expect(aiUse({ versionNo: null, uses: [], sentences, byAgent: new Set() }).drafts).toEqual({ ko: '', en: '' });
});
