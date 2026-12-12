import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { renderBib, withCitationKey } from '../src/reference/bib.ts';
import { type AnalysisInput, ReferenceService } from '../src/reference/reference-service.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
let refs: ReferenceService;
beforeEach(() => {
  f = fixture();
  refs = new ReferenceService(f.database.db, f.events, f.projects);
});
afterEach(() => f.cleanup());

const analysis = (referenceId: number, extra: Partial<AnalysisInput> = {}): AnalysisInput => ({
  referenceId,
  title: 'Attention Is All You Need',
  authors: ['Ashish Vaswani', 'Noam Shazeer'],
  year: 2017,
  venue: 'NeurIPS',
  problem: '순환 신경망의 느린 학습',
  method: '셀프 어텐션만 쓰는 트랜스포머',
  data: 'WMT 2014 영독, 영불',
  results: 'BLEU 최고 기록',
  metrics: [{ name: 'BLEU(EN-DE)', value: '28.4' }],
  limitations: '긴 입력에서 메모리',
  keywords: ['transformer', 'attention'],
  bibtex: '@inproceedings{vaswani2017attention,\n  title={Attention Is All You Need},\n  year={2017}\n}',
  ...extra,
});

test('인용 키를 참고 문헌 키로 바꾼다', () => {
  expect(withCitationKey('@Article{old, title={T}}', 'new-key')).toBe('@article{new-key, title={T}}');
  expect(withCitationKey('  @misc( x ,\n a = {b})', 'k')).toBe('@misc(k,\n a = {b})');
  expect(withCitationKey('title = {no head}', 'k')).toBeNull();
});

test('분석을 저장하면 노트 md 와 bib 를 기록에서 다시 쓴다', () => {
  const p = f.project();
  const ref = refs.addPdf(p.id, 'attention.pdf', tinyPdf(['x']));
  expect(readFileSync(join(p.root, 'references/notes/attention.md'), 'utf8')).toContain('아직 분석하지 않았습니다');
  refs.saveAnalysis(p.id, analysis(ref.id));
  const note = readFileSync(join(p.root, 'references/notes/attention.md'), 'utf8');
  expect(note).toContain('# Attention Is All You Need');
  expect(note).toContain('## 방법\n\n셀프 어텐션만 쓰는 트랜스포머');
  expect(note).toContain('- BLEU(EN-DE): 28.4');
  expect(note).toContain('서버가 기록에서 만든 파일');
  const bib = readFileSync(join(p.root, 'references/references.bib'), 'utf8');
  expect(bib).toContain('@inproceedings{attention,');
  expect(bib).not.toContain('vaswani2017attention');
});

test('bib 는 키 순서, BibTeX 가 없는 참고 문헌은 @misc 로 채운다', () => {
  const p = f.project();
  refs.addLinkOnly(p.id, { title: 'Zeta {Paper}', authors: ['Kim, A.'], year: 2020, url: 'https://x.org/z' }, '링크만');
  const a = refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  refs.saveAnalysis(p.id, analysis(a.id));
  const text = renderBib(refs.list(p.id));
  expect(text.indexOf('@inproceedings{alpha,')).toBeLessThan(text.indexOf('@misc{kim2020,'));
  expect(text).toContain('title = {Zeta Paper}');
  expect(text).toContain('url = {https://x.org/z}');
});

test('지운 참고 문헌의 노트는 지우고 bib 에서도 뺀다. PDF 는 남긴다', () => {
  const p = f.project();
  const a = refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  refs.addPdf(p.id, 'beta.pdf', tinyPdf(['y']));
  writeFileSync(join(p.root, 'references/notes/stray.md'), 'old');
  refs.remove(a.id);
  expect(existsSync(join(p.root, 'references/notes/alpha.md'))).toBe(false);
  expect(existsSync(join(p.root, 'references/notes/stray.md'))).toBe(false);
  expect(existsSync(join(p.root, 'references/notes/beta.md'))).toBe(true);
  expect(existsSync(join(p.root, 'references/alpha.pdf'))).toBe(true);
  expect(readFileSync(join(p.root, 'references/references.bib'), 'utf8')).not.toContain('alpha');
});

test('BibTeX 꼴이 아니면 이유를 담아 거부한다(Claude 가 고쳐 다시 부르게)', () => {
  const p = f.project();
  const ref = refs.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  expect(() => refs.saveAnalysis(p.id, analysis(ref.id, { bibtex: 'Vaswani et al. 2017' }))).toThrow('BibTeX 항목');
  expect(refs.get(ref.id).status).toBe('NEW');
});
