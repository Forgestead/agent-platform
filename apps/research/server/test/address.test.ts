import { afterEach, beforeEach, expect, test } from 'bun:test';

import { lookupWork, parseAddress, type Work } from '../src/reference/address.ts';
import type { Downloaded } from '../src/reference/download.ts';
import { type Fixture, fixture } from './support/fixture.ts';
import { services } from './support/services.ts';

test('주소 가르기: arXiv 번호(새 꼴, 옛 꼴, 판, 주소, 접두어, arXiv DOI)와 DOI(주소, 접두어, 인코딩)', () => {
  expect(parseAddress('2401.12345')).toEqual({ kind: 'arxiv', id: '2401.12345' });
  expect(parseAddress(' arXiv:2401.12345v2 ')).toEqual({ kind: 'arxiv', id: '2401.12345v2' });
  expect(parseAddress('https://arxiv.org/abs/2401.12345')).toEqual({ kind: 'arxiv', id: '2401.12345' });
  expect(parseAddress('arxiv.org/pdf/2401.12345v3.pdf')).toEqual({ kind: 'arxiv', id: '2401.12345v3' });
  expect(parseAddress('https://arxiv.org/abs/hep-th/9901001')).toEqual({ kind: 'arxiv', id: 'hep-th/9901001' });
  expect(parseAddress('10.48550/arXiv.1706.03762')).toEqual({ kind: 'arxiv', id: '1706.03762' });
  expect(parseAddress('10.1038/nature14539')).toEqual({ kind: 'doi', doi: '10.1038/nature14539' });
  expect(parseAddress('https://doi.org/10.1145/3292500.3330701')).toEqual({ kind: 'doi', doi: '10.1145/3292500.3330701' });
  expect(parseAddress('doi: 10.1000/a%2Fb.')).toEqual({ kind: 'doi', doi: '10.1000/a/b' });
  expect(() => parseAddress('')).toThrow('arXiv 번호나 DOI 를 적어 주세요');
  expect(() => parseAddress('https://example.com/paper')).toThrow('읽을 수 없습니다');
  expect(() => parseAddress('arXiv:hello')).toThrow('arXiv 번호로 읽을 수 없습니다');
});

const ATOM = `<?xml version="1.0"?><feed><entry><id>http://arxiv.org/abs/1706.03762v7</id>
<published>2017-06-12T17:57:34Z</published><title>Attention Is All
  You Need</title><author><name>Ashish Vaswani</name></author><author><name>Noam &amp; Shazeer</name></author></entry></feed>`;

function fakeFetch(map: Record<string, { status?: number; body: string }>) {
  const seen: string[] = [];
  const fn = async (url: string) => {
    seen.push(url);
    const hit = Object.entries(map).find(([k]) => url.startsWith(k))?.[1];
    return new Response(hit?.body ?? '', { status: hit?.status ?? (hit === undefined ? 404 : 200) });
  };
  return { fn, seen };
}

test('arXiv 서지 정보: 제목(줄바꿈 접기), 저자(엔티티 풀기), 연도, PDF 주소', async () => {
  const f = fakeFetch({ 'https://export.arxiv.org/api/query': { body: ATOM } });
  expect(await lookupWork({ kind: 'arxiv', id: '1706.03762' }, f.fn)).toEqual({
    title: 'Attention Is All You Need',
    authors: ['Ashish Vaswani', 'Noam & Shazeer'],
    year: 2017,
    venue: 'arXiv',
    url: 'https://arxiv.org/abs/1706.03762',
    pdfUrl: 'https://arxiv.org/pdf/1706.03762',
  });
  expect(f.seen[0]).toBe('https://export.arxiv.org/api/query?id_list=1706.03762&max_results=1');
  const none = fakeFetch({ 'https://export.arxiv.org/api/query': { body: '<feed></feed>' } });
  await expect(lookupWork({ kind: 'arxiv', id: '9999.99999' }, none.fn)).rejects.toThrow('arXiv 에 9999.99999 가 없습니다');
});

test('Crossref 서지 정보: 제목, 저자, 연도, 학술지, PDF 링크가 있을 때만 PDF 주소. 없는 DOI 는 이유', async () => {
  const msg = {
    message: {
      title: ['Deep learning'],
      author: [{ given: 'Yann', family: 'LeCun' }, { name: 'Consortium X' }],
      issued: { 'date-parts': [[2015, 5, 27]] },
      'container-title': ['Nature'],
      link: [
        { URL: 'https://x.example/full.xml', 'content-type': 'text/xml' },
        { URL: 'https://x.example/full.pdf', 'content-type': 'application/pdf' },
      ],
    },
  };
  const f = fakeFetch({ 'https://api.crossref.org/works/': { body: JSON.stringify(msg) } });
  expect(await lookupWork({ kind: 'doi', doi: '10.1038/nature14539' }, f.fn)).toEqual({
    title: 'Deep learning',
    authors: ['Yann LeCun', 'Consortium X'],
    year: 2015,
    venue: 'Nature',
    url: 'https://doi.org/10.1038/nature14539',
    pdfUrl: 'https://x.example/full.pdf',
  });
  expect(f.seen[0]).toBe('https://api.crossref.org/works/10.1038%2Fnature14539');
  await expect(lookupWork({ kind: 'doi', doi: '10.1/none' }, fakeFetch({}).fn)).rejects.toThrow('Crossref 에 DOI 10.1/none 가 없습니다');
});

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

const work: Work = {
  title: 'Attention Is All You Need',
  authors: ['A. Vaswani'],
  year: 2017,
  venue: 'arXiv',
  url: 'https://arxiv.org/abs/1706.03762',
  pdfUrl: 'https://arxiv.org/pdf/1706.03762',
};

test('주소로 추가: PDF 를 받아 참고 문헌(사람이 넣음)과 분석 접수, 같은 문헌은 다시 넣지 않는다', async () => {
  const pdf: Downloaded = { bytes: new TextEncoder().encode('%PDF-1.4\n%%EOF\n'), fileName: '1706.03762.pdf', finalUrl: work.pdfUrl! };
  const s = services(f, { lookup: async () => work, download: async () => pdf });
  const p = f.project();
  const out = await s.candidates.addByAddress(p.id, 'arXiv:1706.03762');
  expect(out).toMatchObject({ linkOnly: false, reason: null });
  expect(out.reference).toMatchObject({ title: work.title, year: 2017, venue: 'arXiv', addedBy: 'USER', url: work.url });
  expect(s.analyzed.map((r) => r.id)).toEqual([out.reference.id]);
  await expect(s.candidates.addByAddress(p.id, '1706.03762')).rejects.toThrow('이미 서재에 있습니다');
});

test('주소로 추가: PDF 가 없으면 링크만, 읽지 못하는 주소와 찾지 못한 문헌은 이유와 함께 거부', async () => {
  const s = services(f, { lookup: async () => ({ ...work, pdfUrl: null }) });
  const p = f.project();
  const out = await s.candidates.addByAddress(p.id, '10.1000/xyz');
  expect(out).toMatchObject({ linkOnly: true, reason: 'PDF 주소가 없습니다.' });
  expect(out.reference).toMatchObject({ status: 'LINK_ONLY', addedBy: 'USER' });
  await expect(services(f).candidates.addByAddress(p.id, 'not an id')).rejects.toThrow('읽을 수 없습니다');
  await expect(services(f).candidates.addByAddress(p.id, '2401.00001')).rejects.toThrow('시험: 서지 정보 묻기 없음');
});
