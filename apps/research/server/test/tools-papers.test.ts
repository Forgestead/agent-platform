import { readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { callTool, services, type TestServices } from './support/services.ts';

let f: Fixture;
let s: TestServices;
beforeEach(() => {
  f = fixture();
  s = services(f);
});
afterEach(() => f.cleanup());

const analysis = (referenceId: number) => ({
  referenceId,
  title: 'Deep Residual Learning',
  authors: ['Kaiming He', 'Xiangyu Zhang'],
  year: 2016,
  venue: 'CVPR',
  problem: '깊은 망의 학습 저하',
  method: '잔차 연결',
  data: 'ImageNet',
  results: '오류율 3.57%',
  metrics: [{ name: 'top-5 error', value: '3.57%' }],
  limitations: '아주 깊은 망의 과적합',
  keywords: ['resnet', 'residual'],
  bibtex: '@inproceedings{he2016, title={Deep Residual Learning}}',
});

test('save_paper_analysis: 분석을 저장하고 DONE, 노트와 bib를 쓴다', async () => {
  const p = f.project();
  const ref = s.references.addPdf(p.id, 'resnet.pdf', tinyPdf(['x']));
  const out = await callTool(s, { projectId: p.id, jobId: 4, kind: 'ANALYZE' }, 'save_paper_analysis', analysis(ref.id));
  expect(out).toMatchObject({ isError: false, text: `분석을 기록했습니다: 참고 문헌 ${ref.id} (resnet)` });
  const saved = s.references.get(ref.id);
  expect(saved).toMatchObject({ status: 'DONE', title: 'Deep Residual Learning', year: 2016, venue: 'CVPR' });
  expect(saved.analysis?.metrics).toEqual([{ name: 'top-5 error', value: '3.57%' }]);
  expect(readFileSync(join(p.root, 'references/notes/resnet.md'), 'utf8')).toContain('잔차 연결');
  expect(readFileSync(join(p.root, 'references/references.bib'), 'utf8')).toContain('@inproceedings{resnet,');
  expect(f.changes.find((c) => c.kind === 'reference' && c.jobId === 4)).toBeDefined();
});

test('save_paper_analysis: notes가 링크라 노트, bib를 못 쓰면 분석은 남기고 서재 메모와 작업 활동에 알린다', async () => {
  const p = f.project();
  const ref = s.references.addPdf(p.id, 'resnet.pdf', tinyPdf(['x']));
  const outside = f.tempDir('ra-outside-');
  // 실험 셸이 notes 를 밖을 가리키는 링크로 바꿔 둔 상황
  rmSync(join(p.root, 'references/notes'), { recursive: true });
  symlinkSync(outside, join(p.root, 'references/notes'));
  const out = await callTool(s, { projectId: p.id, jobId: 4, kind: 'ANALYZE' }, 'save_paper_analysis', analysis(ref.id));
  expect(out.isError).toBe(false);
  expect(out.text).toContain('분석을 기록했습니다');
  expect(out.text).toContain('노트와 bib를 쓰지 못했습니다');
  expect(out.text).toContain('references/notes가 링크');
  const saved = s.references.get(ref.id);
  expect(saved.status).toBe('DONE');
  expect(saved.note).toContain('노트와 bib를 쓰지 못했습니다');
  expect(readdirSync(outside)).toEqual([]);
  // 링크를 치운 뒤 다음에 노트와 bib 를 제대로 쓰면(다른 PDF 를 넣어도) 그 문헌을 다시 분석하지 않아도 메모가 지워진다
  rmSync(join(p.root, 'references/notes'));
  f.changes.length = 0;
  s.references.addPdf(p.id, 'other.pdf', tinyPdf(['y']));
  expect(s.references.get(ref.id)).toMatchObject({ status: 'DONE', note: null });
  expect(readFileSync(join(p.root, 'references/notes/resnet.md'), 'utf8')).toContain('잔차 연결');
  expect(f.changes.some((c) => c.kind === 'reference' && c.id === ref.id)).toBe(true);
});

test('노트와 bib를 다시 쓸 때 그 실패 메모만 지우고 다른 메모(다시 분석 실패)는 둔다', () => {
  const p = f.project();
  const a = s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  s.references.setStatus(a.id, 'DONE', '다시 분석하지 못해 앞 분석을 그대로 둡니다. 시간 초과');
  s.references.addPdf(p.id, 'b.pdf', tinyPdf(['y']));
  expect(s.references.get(a.id).note).toBe('다시 분석하지 못해 앞 분석을 그대로 둡니다. 시간 초과');
});

test('save_paper_analysis: 입력 검사(빈 제목, 빠진 칸, 잘못된 연도)는 이유와 함께 오류', async () => {
  const p = f.project();
  const ref = s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  const empty = await callTool(s, { projectId: p.id }, 'save_paper_analysis', { ...analysis(ref.id), title: ' ' });
  expect(empty.isError).toBe(true);
  expect(empty.text).toContain('title');
  const { method: _m, ...missing } = analysis(ref.id);
  expect((await callTool(s, { projectId: p.id }, 'save_paper_analysis', missing)).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'save_paper_analysis', { ...analysis(ref.id), year: 99999 })).isError).toBe(true);
  expect(s.references.get(ref.id).status).toBe('NEW');
});

test('save_paper_analysis: 다른 프로젝트의 참고 문헌 id는 거부하고 있는 id를 알려 준다', async () => {
  const p = f.project('A');
  const q = f.project('B');
  const mine = s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  const other = s.references.addPdf(q.id, 'b.pdf', tinyPdf(['y']));
  const out = await callTool(s, { projectId: p.id }, 'save_paper_analysis', analysis(other.id));
  expect(out.isError).toBe(true);
  expect(out.text).toContain(`이 프로젝트에 참고 문헌 id ${other.id}가 없습니다. 있는 id: ${mine.id}`);
  expect(s.references.get(other.id).status).toBe('NEW');
});

test('save_comparison: 참고 문헌마다 하나, 다시 부르면 덮어쓴다', async () => {
  const p = f.project();
  const ref = s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  const input = {
    referenceId: ref.id,
    relation: 'SAME_PROBLEM',
    similarities: ['같은 데이터'],
    differences: ['다른 손실'],
    opportunities: ['작은 모델'],
    relevance: 4,
    overlap: 3,
    theme: '지연 예측',
    gist: '같은 문제를 다르게 푼다',
    supports: [],
    coverage: [],
  };
  expect((await callTool(s, { projectId: p.id, jobId: 2 }, 'save_comparison', input)).isError).toBe(false);
  expect(
    (await callTool(s, { projectId: p.id, jobId: 3 }, 'save_comparison', { ...input, relation: 'COMPETING', relevance: 5 })).isError,
  ).toBe(false);
  const rows = s.records.comparisons(p.id);
  expect(rows.length).toBe(1);
  expect(rows[0]).toMatchObject({ relation: 'COMPETING', relevance: 5, jobId: 3, differences: ['다른 손실'] });
});

test('save_comparison: 관계와 관련도 범위, 다른 프로젝트의 id를 검사한다', async () => {
  const p = f.project();
  const ref = s.references.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  const base = {
    referenceId: ref.id,
    relation: 'SAME_METHOD',
    similarities: [],
    differences: [],
    opportunities: [],
    relevance: 3,
    overlap: 3,
    theme: '지연 예측',
    gist: '같은 문제를 다르게 푼다',
    supports: [],
    coverage: [],
  };
  expect((await callTool(s, { projectId: p.id }, 'save_comparison', { ...base, relevance: 6 })).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'save_comparison', { ...base, relation: '같은 문제' })).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'save_comparison', { ...base, referenceId: 999 })).text).toContain('참고 문헌 id 999');
  expect(s.records.comparisons(p.id)).toEqual([]);
});

test('save_positioning: 차별점과 공백을 프로젝트에 남긴다(차별점은 하나 이상)', async () => {
  const p = f.project();
  expect((await callTool(s, { projectId: p.id }, 'save_positioning', { differentiators: [], gaps: ['x'] })).isError).toBe(true);
  const out = await callTool(s, { projectId: p.id, jobId: 9 }, 'save_positioning', {
    differentiators: ['작은 모델로\n긴 문맥'],
    gaps: ['한국어 평가 없음'],
  });
  expect(out.isError).toBe(false);
  expect(s.projects.get(p.id).positioning).toEqual({ differentiators: ['작은 모델로 긴 문맥'], gaps: ['한국어 평가 없음'] });
  expect(f.changes.some((c) => c.kind === 'positioning' && c.jobId === 9)).toBe(true);
});

test('add_candidate: 후보를 남기고 같은 주소는 합치며, http(s)가 아닌 주소와 관련도 범위를 거부한다', async () => {
  const p = f.project();
  const input = {
    title: 'BERT',
    authors: ['Jacob Devlin'],
    year: 2019,
    url: 'https://arxiv.org/abs/1810.04805',
    pdfUrl: 'https://arxiv.org/pdf/1810.04805',
    summary: '양방향 사전학습',
    reason: '기반 모델',
    relevance: 4,
  };
  expect((await callTool(s, { projectId: p.id, jobId: 5, kind: 'SEARCH' }, 'add_candidate', input)).text).toMatch(
    /^후보 \d+ 를 기록했습니다/,
  );
  expect((await callTool(s, { projectId: p.id, kind: 'SEARCH' }, 'add_candidate', { ...input, reason: '다시' })).text).toContain(
    '합쳤습니다',
  );
  expect((await callTool(s, { projectId: p.id }, 'add_candidate', { ...input, url: 'file:///etc/passwd', title: 'X' })).isError).toBe(true);
  expect((await callTool(s, { projectId: p.id }, 'add_candidate', { ...input, relevance: 0, title: 'Y' })).isError).toBe(true);
  const rows = s.candidates.list(p.id);
  expect(rows.length).toBe(1);
  expect(rows[0]).toMatchObject({ reason: '다시', pdfUrl: 'https://arxiv.org/pdf/1810.04805', jobId: 5, state: 'PENDING' });
});
