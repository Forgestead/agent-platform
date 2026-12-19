import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { bibEntry, renderBib, withCitationKey } from '../src/reference/bib.ts';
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
  // 짝이 맞는 중괄호(대문자 보호)는 그대로 둔다
  expect(text).toContain('title = {Zeta {Paper}}');
  expect(text).toContain('url = {https://x.org/z}');
});

test('@misc 의 값은 LaTeX 특수 문자를 막는다. 짝이 안 맞는 중괄호는 글자로, url 은 % 와 # 만', () => {
  const p = f.project();
  const ref = refs.addLinkOnly(
    p.id,
    {
      title: 'Weird {Title} 100% & C:\\new_dir $x$ #1 ~ é^2 한글',
      authors: ["O'Brien {X", 'Kim_A'],
      year: 2020,
      venue: 'Venue & Co',
      url: 'https://x.org/a%20b?q=1&r=_#sec{1}',
    },
    '링크만',
  );
  const entry = bibEntry(refs.get(ref.id));
  expect(entry).toContain('  title = {Weird {Title} 100\\% \\& C:\\textbackslash{}new\\_dir \\$x\\$ \\#1 \\~{} é\\^{}2 한글}');
  expect(entry).toContain("  author = {O'Brien \\textbraceleft{}X and Kim\\_A}");
  expect(entry).toContain('  howpublished = {Venue \\& Co}');
  // url 은 \url 이 그대로 받는 글자는 두고, 주석(%)과 매개변수(#)만 막는다. 중괄호는 %7B, %7D 로
  expect(entry).toContain('  url = {https://x.org/a\\%20b?q=1&r=_\\#sec\\%7B1\\%7D}');
  // 값 안의 중괄호가 항목의 짝을 깨지 않는다
  let depth = 0;
  for (const ch of entry.replace(/\\[{}]/g, '')) {
    depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
    expect(depth).toBeGreaterThanOrEqual(0);
  }
  expect(depth).toBe(0);
});

test('기록의 BibTeX(Claude 가 쓴 것)는 첫 항목 하나만 싣고, 짝이 안 맞으면 @misc 로 채운다', () => {
  const p = f.project();
  const a = refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  refs.saveAnalysis(p.id, analysis(a.id, { bibtex: '@article{x, title={T {A}}}\n\n@misc{y, title={U}}\n% 꼬리' }));
  expect(bibEntry(refs.get(a.id))).toBe('@article{alpha, title={T {A}}}');
  refs.saveAnalysis(p.id, analysis(a.id, { bibtex: '@misc( x , title = {(괄호)} ) 뒤 글' }));
  expect(bibEntry(refs.get(a.id))).toBe('@misc(alpha, title = {(괄호)} )');
  refs.saveAnalysis(p.id, analysis(a.id, { bibtex: '@article{x, title={T}' }));
  expect(bibEntry(refs.get(a.id))).toStartWith('@misc{alpha,\n  title = {Attention Is All You Need}');
});

test('지운 참고 문헌의 노트는 지우고 bib 에서도 뺀다. PDF 는 남긴다', () => {
  const p = f.project();
  const a = refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  refs.addPdf(p.id, 'beta.pdf', tinyPdf(['y']));
  refs.remove(a.id);
  expect(existsSync(join(p.root, 'references/notes/alpha.md'))).toBe(false);
  expect(existsSync(join(p.root, 'references/notes/beta.md'))).toBe(true);
  expect(existsSync(join(p.root, 'references/alpha.pdf'))).toBe(true);
  expect(readFileSync(join(p.root, 'references/references.bib'), 'utf8')).not.toContain('alpha');
});

test('서버 표식이 없는 노트(사람이 쓴 것)는 지우지도 덮지도 않는다', () => {
  const p = f.project();
  mkdirSync(join(p.root, 'references/notes'), { recursive: true });
  writeFileSync(join(p.root, 'references/notes/my-reading.md'), '# 내가 쓴 메모');
  writeFileSync(join(p.root, 'references/notes/alpha.md'), '# 사람이 먼저 쓴 alpha 노트');
  refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  refs.addPdf(p.id, 'beta.pdf', tinyPdf(['y']));
  expect(readFileSync(join(p.root, 'references/notes/my-reading.md'), 'utf8')).toBe('# 내가 쓴 메모');
  expect(readFileSync(join(p.root, 'references/notes/alpha.md'), 'utf8')).toBe('# 사람이 먼저 쓴 alpha 노트');
  expect(readFileSync(join(p.root, 'references/notes/beta.md'), 'utf8')).toContain('서버가 기록에서 만든 파일');
});

test('서버 표식이 없는 references.bib 는 덮지 않고 서버 것은 research-agent.bib 에 쓴다', () => {
  const p = f.project();
  mkdirSync(join(p.root, 'references'), { recursive: true });
  const mine = '@article{mine2020,\n  title = {손으로 관리하는 bib}\n}\n';
  writeFileSync(join(p.root, 'references/references.bib'), mine);
  refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  expect(readFileSync(join(p.root, 'references/references.bib'), 'utf8')).toBe(mine);
  expect(readFileSync(join(p.root, 'references/research-agent.bib'), 'utf8')).toContain('@misc{alpha,');
});

test('notes 가 밖을 가리키는 링크면 밖의 파일을 지우거나 쓰지 않는다', () => {
  const p = f.project();
  const outside = f.tempDir('ra-outside-');
  writeFileSync(join(outside, 'victim.md'), '밖의 파일');
  mkdirSync(join(p.root, 'references'), { recursive: true });
  symlinkSync(outside, join(p.root, 'references/notes'));
  refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  expect(readFileSync(join(outside, 'victim.md'), 'utf8')).toBe('밖의 파일');
  expect(existsSync(join(outside, 'alpha.md'))).toBe(false);
});

test('references.bib 나 노트 파일이 링크면 따라가 쓰지 않는다', () => {
  const p = f.project();
  const outside = f.tempDir('ra-outside-');
  writeFileSync(join(outside, 'target.bib'), '밖의 bib');
  writeFileSync(join(outside, 'target.md'), '밖의 노트');
  mkdirSync(join(p.root, 'references/notes'), { recursive: true });
  symlinkSync(join(outside, 'target.bib'), join(p.root, 'references/references.bib'));
  symlinkSync(join(outside, 'target.md'), join(p.root, 'references/notes/alpha.md'));
  refs.addPdf(p.id, 'alpha.pdf', tinyPdf(['x']));
  expect(readFileSync(join(outside, 'target.bib'), 'utf8')).toBe('밖의 bib');
  expect(readFileSync(join(outside, 'target.md'), 'utf8')).toBe('밖의 노트');
  expect(readFileSync(join(p.root, 'references/research-agent.bib'), 'utf8')).toContain('@misc{alpha,');
});

test('BibTeX 꼴이 아니면 이유를 담아 거부한다(Claude 가 고쳐 다시 부르게)', () => {
  const p = f.project();
  const ref = refs.addPdf(p.id, 'a.pdf', tinyPdf(['x']));
  expect(() => refs.saveAnalysis(p.id, analysis(ref.id, { bibtex: 'Vaswani et al. 2017' }))).toThrow('BibTeX 항목');
  expect(refs.get(ref.id).status).toBe('NEW');
});
