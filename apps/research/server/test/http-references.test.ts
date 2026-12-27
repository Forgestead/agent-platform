import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import type { AcceptView, CandidateView, ComparisonsView, ErrorBody, JobView, ReferenceView } from '../src/api/views.ts';
import { DownloadError } from '../src/reference/download.ts';
import { type HttpRig, httpRig } from './support/http.ts';

let rig: HttpRig;
let downloads: string[];
beforeEach(() => {
  downloads = [];
  rig = httpRig({
    download: async (url) => {
      downloads.push(url);
      if (url.includes('broken')) {
        throw new DownloadError('PDF 가 아닙니다(%PDF 머리 없음).');
      }
      return { bytes: tinyPdf(['downloaded']), fileName: 'attention.pdf', finalUrl: url };
    },
  });
});
afterEach(() => rig.close());

interface Upload {
  readonly added: ReferenceView[];
  readonly jobs: JobView[];
  readonly errors: { name: string; error: string }[];
}

function form(...files: [string, Uint8Array | string][]): FormData {
  const data = new FormData();
  for (const [name, bytes] of files) {
    data.append('file', new File([bytes], name));
  }
  return data;
}

const analysis = (referenceId: number) => ({
  referenceId,
  title: 'Attention Is All You Need',
  authors: ['Ashish Vaswani', 'Noam Shazeer'],
  year: 2017,
  venue: 'NeurIPS',
  problem: '순차 계산',
  method: 'Transformer',
  data: 'WMT14',
  results: 'BLEU 28.4',
  metrics: [{ name: 'BLEU', value: '28.4' }],
  limitations: '긴 입력의 비용',
  keywords: ['attention'],
  bibtex: '@inproceedings{x, title={Attention Is All You Need}, year={2017}}',
});

test('PDF 올리기: references/ 에 정리한 이름으로 저장, 참고 문헌, ANALYZE 접수 -> 분석 기록 -> 노트와 bib', async () => {
  const p = await rig.project();
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__save_paper_analysis', analysis(rig.s.references.list(p.id)[0]!.id));
  });
  const res = await rig.call('POST', `/api/projects/${p.id}/references`, form(['../../evil name.pdf', tinyPdf(['a'])]));
  expect(res.status).toBe(201);
  const up = (await res.json()) as Upload;
  const refId = up.added[0]!.id;
  expect(up.added[0]).toMatchObject({ file: 'references/evil name.pdf', status: 'NEW', addedBy: 'USER' });
  expect(up.jobs.map((j) => j.kind)).toEqual(['ANALYZE']);
  expect(existsSync(join(p.root, 'references/evil name.pdf'))).toBe(true);
  await rig.idle();
  const [ref] = await rig.json<ReferenceView[]>('GET', `/api/projects/${p.id}/references`);
  expect(ref).toMatchObject({ key: 'evil-name', status: 'DONE', title: 'Attention Is All You Need', year: 2017 });
  expect(ref?.analysis?.method).toBe('Transformer');
  const note = await rig.json<{ text: string }>('GET', `/api/references/${refId}/note`);
  expect(note.text).toContain('## 방법');
  expect(readFileSync(join(p.root, 'references/references.bib'), 'utf8')).toContain('@inproceedings{evil-name,');
});

test('PDF 검사: 확장자, %PDF 머리, 빈 올리기, multipart 아님. 섞여 있으면 받은 것만 넣고 거부 이유를 준다', async () => {
  const p = await rig.project();
  rig.respond(() => ({}));
  const mixed = (await (
    await rig.call(
      'POST',
      `/api/projects/${p.id}/references`,
      form(['ok.pdf', tinyPdf(['x'])], ['notes.txt', 'hello'], ['fake.pdf', 'not a pdf']),
    )
  ).json()) as Upload;
  expect(mixed.added.map((r) => r.file)).toEqual(['references/ok.pdf']);
  expect(mixed.errors.map((e) => e.name)).toEqual(['notes.txt', 'fake.pdf']);
  expect(mixed.errors[0]?.error).toContain('.pdf');
  expect(mixed.errors[1]?.error).toContain('%PDF');
  const none = await rig.call('POST', `/api/projects/${p.id}/references`, form(['bad.pdf', 'x']));
  expect(none.status).toBe(400);
  // 하나도 못 넣으면 오류 응답 모양(ok, result)과 올리기 결과(errors 등)를 함께 준다
  const noneBody = (await none.json()) as Upload & ErrorBody;
  expect(noneBody).toMatchObject({ ok: false, added: [], jobs: [] });
  expect(noneBody.result).toContain('bad.pdf');
  expect(noneBody.errors.map((e) => e.name)).toEqual(['bad.pdf']);
  expect((await rig.call('POST', `/api/projects/${p.id}/references`, new FormData())).status).toBe(400);
  expect((await rig.call('POST', `/api/projects/${p.id}/references`, { file: 'x' })).status).toBe(400);
  await rig.idle();
});

test('폴더 훑기: references/ 에 직접 넣은 PDF 를 등록하고 분석을 접수한다. 다시 분석, 지우기(PDF 는 남는다)', async () => {
  const p = await rig.project();
  mkdirSync(join(p.root, 'references'));
  writeFileSync(join(p.root, 'references/direct.pdf'), tinyPdf(['d']));
  rig.respond(() => ({}));
  const scanned = await rig.json<Upload>('POST', `/api/projects/${p.id}/references/scan`, undefined, 200);
  expect(scanned.added.map((r) => r.file)).toEqual(['references/direct.pdf']);
  expect(scanned.jobs.length).toBe(1);
  await rig.idle();
  const id = scanned.added[0]!.id;
  expect(rig.s.references.get(id).status).toBe('FAILED');
  const again = await rig.json<JobView>('POST', `/api/references/${id}/analyze`, undefined, 202);
  expect(again.kind).toBe('ANALYZE');
  await rig.idle();
  await rig.json('DELETE', `/api/references/${id}`, undefined, 200);
  expect(await rig.json<unknown[]>('GET', `/api/projects/${p.id}/references`)).toEqual([]);
  expect(existsSync(join(p.root, 'references/direct.pdf'))).toBe(true);
});

test('비교: 분석한 문헌이 없으면 400, 비교 기록과 차별점이 비교 화면에 나온다', async () => {
  const p = await rig.project();
  expect((await rig.call('POST', `/api/projects/${p.id}/jobs/compare`)).status).toBe(400);
  const ref = rig.s.references.addPdf(p.id, 'a.pdf', tinyPdf(['a']));
  rig.s.references.saveAnalysis(p.id, { ...analysis(ref.id), venue: null });
  const axes = ['긴 문맥', '작은 모델', '한국어'].map((name) => ({ name, description: `${name}을 다룬다` }));
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__set_comparison_axes', { axes });
    await tools.call('mcp__research__save_comparison', {
      referenceId: ref.id,
      relation: 'FOUNDATION',
      similarities: ['어텐션'],
      differences: ['작은 모델'],
      opportunities: ['긴 문맥'],
      relevance: 4,
      overlap: 2,
      theme: '기반 모델',
      gist: '어텐션을 쓰지만 작은 모델은 다루지 않는다',
      evidence: [{ stance: 'SUPPORTS', claim: '긴 문맥', point: '어텐션만으로 충분하다', quote: 'Attention is all you need.', page: 1 }],
      coverage: axes.map((a) => ({ axis: a.name, level: 'NONE' })),
    });
    await tools.call('mcp__research__save_positioning', { differentiators: ['노트북 GPU 에서'], gaps: ['작은 모델의 긴 문맥 평가 없음'] });
  });
  await rig.json('POST', `/api/projects/${p.id}/jobs/compare`, undefined, 202);
  await rig.idle();
  const view = await rig.json<ComparisonsView>('GET', `/api/projects/${p.id}/comparisons`);
  expect(view).toMatchObject({ comparable: 1, pending: 0, axes, uncompared: [] });
  expect(view.items).toEqual([
    expect.objectContaining({
      referenceId: ref.id,
      referenceKey: 'a',
      relation: 'FOUNDATION',
      relevance: 4,
      differences: ['작은 모델'],
      overlap: 2,
      basis: 'FULL_TEXT',
    }),
  ]);
  expect(view.positioning).toEqual({ differentiators: ['노트북 GPU 에서'], gaps: ['작은 모델의 긴 문맥 평가 없음'] });
  // 새로 비교할 것이 없으면 400, 전부 다시 비교는 된다
  expect((await rig.call('POST', `/api/projects/${p.id}/jobs/compare`, { onlyNew: true })).status).toBe(400);
  expect((await rig.call('POST', `/api/projects/${p.id}/jobs/compare`, { onlyNew: 'x' })).status).toBe(400);
});

test('검색: 키워드 검사, 후보 기록(같은 주소는 하나로), 무시, 추가(PDF 받아 분석, 없으면 링크만, 실패면 이유)', async () => {
  const p = await rig.project();
  expect((await rig.call('POST', `/api/projects/${p.id}/jobs/search`, { keywords: [] })).status).toBe(400);
  expect((await rig.call('POST', `/api/projects/${p.id}/jobs/search`, { keywords: 'rag' })).status).toBe(400);
  const cand = (title: string, url: string, pdfUrl?: string) => ({
    title,
    authors: ['A Kim'],
    year: 2024,
    venue: 'arXiv',
    url,
    ...(pdfUrl ? { pdfUrl } : {}),
    summary: '요약',
    reason: '이유',
    relevance: 3,
  });
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__add_candidate', cand('With PDF', 'https://arxiv.org/abs/1', 'https://arxiv.org/pdf/1'));
    await tools.call('mcp__research__add_candidate', cand('With PDF again', 'https://arxiv.org/abs/1/'));
    await tools.call('mcp__research__add_candidate', cand('Link Only', 'https://example.org/paper'));
    await tools.call('mcp__research__add_candidate', cand('Broken', 'https://example.org/b', 'https://example.org/broken.pdf'));
    await tools.call('mcp__research__add_candidate', cand('Skip', 'https://example.org/s'));
  });
  await rig.json('POST', `/api/projects/${p.id}/jobs/search`, { keywords: ['long context'] }, 202);
  await rig.idle();
  const all = await rig.json<CandidateView[]>('GET', `/api/projects/${p.id}/candidates?state=PENDING`);
  expect(all.map((c) => c.title).sort()).toEqual(['Broken', 'Link Only', 'Skip', 'With PDF again']);
  // 같은 주소로 다시 온 후보는 하나로 합치고, 빠진 PDF 주소는 지킨다
  expect(all.find((c) => c.title === 'With PDF again')?.pdfUrl).toBe('https://arxiv.org/pdf/1');
  const byTitle = (t: string) => all.find((c) => c.title === t)!;

  rig.respond(() => ({}));
  const withPdf = await rig.json<AcceptView>('POST', `/api/candidates/${byTitle('With PDF again').id}/accept`, undefined, 200);
  expect(withPdf).toMatchObject({
    linkOnly: false,
    reason: null,
    reference: { file: 'references/attention.pdf', addedBy: 'SEARCH', url: 'https://arxiv.org/abs/1/', key: 'kim2024' },
  });
  expect(downloads).toEqual(['https://arxiv.org/pdf/1']);
  const link = await rig.json<AcceptView>('POST', `/api/candidates/${byTitle('Link Only').id}/accept`, undefined, 200);
  expect(link).toMatchObject({
    linkOnly: true,
    reason: 'PDF 주소가 없습니다.',
    analyzeError: null,
    reference: { status: 'LINK_ONLY', file: null },
  });
  const broken = await rig.json<AcceptView>('POST', `/api/candidates/${byTitle('Broken').id}/accept`, undefined, 200);
  expect(broken.linkOnly).toBe(true);
  expect(broken.reason).toContain('%PDF');
  // 원인만 담는다(화면이 「PDF 를 받지 못해 링크만 넣었습니다」를 붙인다 — 두 번 겹치지 않게)
  expect(broken.reason).not.toContain('링크만 넣었습니다');
  const skipped = await rig.json<CandidateView>('POST', `/api/candidates/${byTitle('Skip').id}/dismiss`, undefined, 200);
  expect(skipped.state).toBe('DISMISSED');
  expect((await rig.call('POST', `/api/candidates/${byTitle('Skip').id}/accept`)).status).toBe(400);
  expect((await rig.call('GET', `/api/projects/${p.id}/candidates?state=NOPE`)).status).toBe(400);
  await rig.idle();
  // 받은 PDF 는 분석을 접수했다
  expect(rig.s.jobs.list(p.id, { kinds: ['ANALYZE'] }).length).toBe(1);
  // 링크만 참고 문헌은 분석할 수 없다
  expect((await rig.call('POST', `/api/references/${link.reference.id}/analyze`)).status).toBe(400);
});

test('bib 내려받기: 기록의 BibTeX 를 키 순서로 첨부 파일로 주고, 참고 문헌마다 항목 하나를 싣는다', async () => {
  const p = await rig.project();
  const empty = await rig.call('GET', `/api/projects/${p.id}/bib`);
  expect(empty.status).toBe(200);
  expect(await empty.text()).toBe('');
  const zeta = rig.s.references.addLinkOnly(
    p.id,
    { title: 'Zeta {Paper}', authors: ['Kim, A.'], year: 2020, url: 'https://x.org/z' },
    'link',
  );
  const alpha = rig.s.references.addPdf(p.id, 'alpha.pdf', tinyPdf(['a']));
  rig.s.references.saveAnalysis(p.id, analysis(alpha.id));

  const res = await rig.call('GET', `/api/projects/${p.id}/bib`);
  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toBe('application/x-bibtex; charset=utf-8');
  // 프로젝트 이름 「시험 연구」
  expect(res.headers.get('content-disposition')).toBe(
    `attachment; filename="references.bib"; filename*=UTF-8''%EC%8B%9C%ED%97%98%20%EC%97%B0%EA%B5%AC.bib`,
  );
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  const text = await res.text();
  expect(text.startsWith('@inproceedings{alpha,')).toBe(true);
  expect(text.indexOf('@inproceedings{alpha,')).toBeLessThan(text.indexOf(`@misc{${zeta.key},`));
  expect(text.endsWith('}\n')).toBe(true);

  const refs = await rig.json<ReferenceView[]>('GET', `/api/projects/${p.id}/references`);
  const byId = (id: number) => refs.find((r) => r.id === id)!;
  expect(byId(alpha.id).bibtex).toBe('@inproceedings{alpha, title={Attention Is All You Need}, year={2017}}');
  expect(byId(zeta.id).bibtex).toContain(`@misc{${zeta.key},\n  title = {Zeta {Paper}}`);
  // 내려받은 파일은 항목들을 빈 줄로 이은 것과 같다
  expect(text).toBe(`${byId(alpha.id).bibtex}\n\n${byId(zeta.id).bibtex}\n`);
  expect((await rig.call('GET', '/api/projects/9999/bib')).status).toBe(404);
});

test('bib 내려받기의 파일 이름: ASCII 는 references.bib 그대로, filename* 에 프로젝트 이름(못 쓰는 글자는 _)', async () => {
  const p = await rig.project('ViT 연구/1차: "작은" 데이터 (v2)*');
  const res = await rig.call('GET', `/api/projects/${p.id}/bib`);
  expect(res.headers.get('content-disposition')).toBe(
    `attachment; filename="references.bib"; filename*=UTF-8''ViT%20%EC%97%B0%EA%B5%AC_1%EC%B0%A8_%20_%EC%9E%91%EC%9D%80_%20%EB%8D%B0%EC%9D%B4%ED%84%B0%20%28v2%29_.bib`,
  );
  // 다 떼고 남는 것이 없으면 references
  const dots = await rig.project(' ... ');
  expect((await rig.call('GET', `/api/projects/${dots.id}/bib`)).headers.get('content-disposition')).toBe(
    `attachment; filename="references.bib"; filename*=UTF-8''references.bib`,
  );
});

test('링크만 있는 문헌에 PDF 를 붙인다: 같은 문헌으로 남고, 분석한 뒤 원문으로 다시 비교할 대상이 된다', async () => {
  const p = await rig.project();
  const ref = rig.s.references.addLinkOnly(
    p.id,
    { title: 'Attention', authors: ['A Vaswani'], year: 2017, summary: '초록' },
    'PDF 주소 없음',
  );
  rig.s.references.setMemo(ref.id, '내 메모');
  rig.respond(async (_req, tools) => {
    await tools.call('mcp__research__save_paper_analysis', analysis(ref.id));
  });
  const path = `/api/references/${ref.id}/pdf`;
  expect((await rig.call('POST', path, form(['a.pdf', 'not a pdf']))).status).toBe(400);
  expect((await rig.call('POST', path, form(['a.pdf', tinyPdf(['a'])], ['b.pdf', tinyPdf(['b'])]))).status).toBe(400);
  expect(rig.s.references.get(ref.id)).toMatchObject({ file: null, status: 'LINK_ONLY' });
  expect((await rig.call('POST', path, form(['attention.pdf', tinyPdf(['attention'])]))).status).toBe(202);
  await rig.idle();
  const rows = rig.s.references.list(p.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ id: ref.id, key: ref.key, memo: '내 메모', file: 'references/attention.pdf', status: 'DONE' });
  expect((await rig.call('POST', path, form(['again.pdf', tinyPdf(['x'])]))).status).toBe(400);
});
