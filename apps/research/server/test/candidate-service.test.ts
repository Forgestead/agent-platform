import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { eq } from 'drizzle-orm';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { candidate, type ReferenceRow } from '../src/db/schema.ts';
import { type CandidateInput, CandidateService } from '../src/reference/candidate-service.ts';
import { type Downloaded, DownloadError } from '../src/reference/download.ts';
import { ReferenceService } from '../src/reference/reference-service.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
let refs: ReferenceService;
let analyzed: ReferenceRow[];
let downloads: string[];
let download: (url: string) => Promise<Downloaded>;
let candidates: CandidateService;

beforeEach(() => {
  f = fixture();
  refs = new ReferenceService(f.database.db, f.events, f.projects);
  analyzed = [];
  downloads = [];
  download = async (url) => {
    downloads.push(url);
    return { bytes: tinyPdf(['p']), fileName: 'paper.pdf', finalUrl: url };
  };
  candidates = new CandidateService(f.database.db, f.events, f.projects, refs, {
    download: (url) => download(url),
    analyze: (ref) => analyzed.push(ref),
  });
});
afterEach(() => f.cleanup());

const input = (extra: Partial<CandidateInput> = {}): CandidateInput => ({
  title: 'Retrieval-Augmented Generation',
  authors: ['Patrick Lewis'],
  year: 2020,
  venue: 'NeurIPS',
  url: 'https://arxiv.org/abs/2005.11401',
  pdfUrl: 'https://arxiv.org/pdf/2005.11401',
  summary: '검색과 생성을 묶는다',
  reason: '내 연구의 기반',
  relevance: 5,
  ...extra,
});

test('같은 주소나 같은 제목의 후보는 하나로 합치고 상태는 그대로 둔다', () => {
  const p = f.project();
  const first = candidates.record(p.id, input(), 7);
  expect(first.merged).toBe(false);
  expect(first.row.jobId).toBe(7);
  expect(candidates.record(p.id, input({ url: 'http://www.arxiv.org/abs/2005.11401/', reason: '새 이유' })).merged).toBe(true);
  expect(candidates.record(p.id, input({ url: 'https://other.org', title: 'retrieval augmented generation!' })).merged).toBe(true);
  candidates.dismiss(first.row.id);
  candidates.record(p.id, input());
  const all = candidates.list(p.id);
  expect(all.length).toBe(1);
  expect(all[0]?.state).toBe('DISMISSED');
  expect(candidates.record(p.id, input({ title: 'Other', url: 'https://x.org/other' })).merged).toBe(false);
});

test('「추가」: PDF 주소가 있으면 받아서 참고 문헌으로 넣고 분석을 접수한다', async () => {
  const p = f.project();
  const c = candidates.record(p.id, input()).row;
  const result = await candidates.accept(c.id);
  expect(downloads).toEqual(['https://arxiv.org/pdf/2005.11401']);
  expect(result.linkOnly).toBe(false);
  expect(result.reference).toMatchObject({
    status: 'NEW',
    addedBy: 'SEARCH',
    title: 'Retrieval-Augmented Generation',
    file: 'references/paper.pdf',
    key: 'lewis2020',
  });
  expect(analyzed.map((r) => r.id)).toEqual([result.reference.id]);
  expect(existsSync(join(p.root, 'references/paper.pdf'))).toBe(true);
  expect(candidates.get(c.id)).toMatchObject({ state: 'ADDED', referenceId: result.reference.id });
  await expect(candidates.accept(c.id)).rejects.toThrow('이미 추가한 후보');
});

test('PDF 주소가 없으면 링크만 넣고 이유를 남긴다', async () => {
  const p = f.project();
  const c = candidates.record(p.id, input({ pdfUrl: null })).row;
  const result = await candidates.accept(c.id);
  expect(result).toMatchObject({ linkOnly: true, reason: 'PDF 주소가 없습니다.' });
  expect(result.reference).toMatchObject({
    status: 'LINK_ONLY',
    file: null,
    url: 'https://arxiv.org/abs/2005.11401',
    note: 'PDF 주소가 없어 링크만 넣었습니다.',
  });
  expect(analyzed).toEqual([]);
});

test('내려받기가 거부되면 링크만 넣고 거부 이유를 보인다', async () => {
  const p = f.project();
  download = async () => {
    throw new DownloadError('이 PC 나 내부망 주소는 받지 않습니다: x -> 10.0.0.1');
  };
  const c = candidates.record(p.id, input()).row;
  const result = await candidates.accept(c.id);
  expect(result.linkOnly).toBe(true);
  expect(result.reference.note).toContain('내부망 주소는 받지 않습니다');
  expect(result.reference.status).toBe('LINK_ONLY');
});

test('받은 것이 PDF 검사를 통과하지 못해도 링크만 넣는다', async () => {
  const p = f.project();
  download = async (url) => ({ bytes: new TextEncoder().encode('<html>'), fileName: 'x.pdf', finalUrl: url });
  const result = await candidates.accept(candidates.record(p.id, input()).row.id);
  expect(result.linkOnly).toBe(true);
  expect(result.reason).toContain('PDF 내용이 아닙니다');
});

test('「무시」는 DISMISSED, 다시 무시하거나 추가할 수 없다', async () => {
  const p = f.project();
  const c = candidates.record(p.id, input()).row;
  candidates.dismiss(c.id);
  expect(candidates.list(p.id, 'DISMISSED').length).toBe(1);
  expect(candidates.list(p.id, 'PENDING').length).toBe(0);
  expect(() => candidates.dismiss(c.id)).toThrow('이미 무시한');
  await expect(candidates.accept(c.id)).rejects.toThrow('이미 무시한');
});

test('PDF 를 받아 넣은 뒤 분석 접수가 실패해도 링크만 참고 문헌을 하나 더 넣지 않는다', async () => {
  const p = f.project();
  candidates = new CandidateService(f.database.db, f.events, f.projects, refs, {
    download: (url) => download(url),
    analyze: () => {
      throw new Error('줄이 닫혔습니다');
    },
  });
  const c = candidates.record(p.id, input()).row;
  const result = await candidates.accept(c.id);
  expect(result.linkOnly).toBe(false);
  expect(result.reason).toBeNull();
  expect(result.analyzeError).toContain('줄이 닫혔습니다');
  expect(refs.list(p.id).map((r) => [r.status, r.file])).toEqual([['NEW', 'references/paper.pdf']]);
  expect(candidates.get(c.id)).toMatchObject({ state: 'ADDED', referenceId: result.reference.id });
});

test('같은 후보의 「추가」를 동시에 두 번 눌러도 참고 문헌과 PDF 는 하나', async () => {
  const p = f.project();
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  download = async (url) => {
    downloads.push(url);
    await gate;
    return { bytes: tinyPdf(['p']), fileName: 'paper.pdf', finalUrl: url };
  };
  const c = candidates.record(p.id, input()).row;
  const first = candidates.accept(c.id);
  expect(candidates.get(c.id).state).toBe('ADDING');
  await expect(candidates.accept(c.id)).rejects.toThrow('추가하는 중인 후보입니다');
  expect(() => candidates.dismiss(c.id)).toThrow('추가하는 중인 후보입니다');
  release();
  await first;
  expect(downloads.length).toBe(1);
  expect(refs.list(p.id).length).toBe(1);
  expect(existsSync(join(p.root, 'references/paper-2.pdf'))).toBe(false);
  expect(candidates.get(c.id).state).toBe('ADDED');
});

test('「추가」가 예상하지 못하게 실패하면 후보를 대기로 되돌리고, 다시 켜면 멈춘 「추가 중」도 대기로', async () => {
  const p = f.project();
  const c = candidates.record(p.id, input()).row;
  rmSync(p.root, { recursive: true, force: true });
  await expect(candidates.accept(c.id)).rejects.toThrow();
  expect(candidates.get(c.id).state).toBe('PENDING');
  expect(refs.list(p.id)).toEqual([]);

  f.database.db.update(candidate).set({ state: 'ADDING' }).where(eq(candidate.id, c.id)).run();
  expect(candidates.releaseStale()).toBe(1);
  expect(candidates.get(c.id).state).toBe('PENDING');
});

test('폴더의 PDF 가져오기: 등록하지 않은 PDF 만, PDF 가 아닌 것은 건너뛴다', () => {
  const p = f.project();
  refs.addPdf(p.id, 'known.pdf', tinyPdf(['k']));
  writeFileSync(join(p.root, 'references', 'dropped.pdf'), tinyPdf(['d']));
  writeFileSync(join(p.root, 'references', 'fake.pdf'), 'not a pdf');
  const added = refs.scanFolder(p.id);
  expect(added.map((r) => r.file)).toEqual(['references/dropped.pdf']);
  expect(refs.scanFolder(p.id)).toEqual([]);
});
