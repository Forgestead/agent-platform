import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { tinyPdf } from '../scripts/tiny-pdf.ts';
import { checkPdf, isPdfHeader, referenceKey, sanitizePdfName, savePdf, uniqueName } from '../src/reference/pdf-file.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

const PDF = tinyPdf(['Hello']);

test('PDF 검사: 확장자, 빈 파일, 크기, %PDF 머리', () => {
  expect(() => checkPdf('a.pdf', PDF)).not.toThrow();
  expect(() => checkPdf('A.PDF', PDF)).not.toThrow();
  expect(() => checkPdf('a.txt', PDF)).toThrow('PDF 파일(.pdf)만');
  expect(() => checkPdf('a.pdf', new Uint8Array())).toThrow('빈 파일');
  expect(() => checkPdf('a.pdf', PDF, 10)).toThrow('너무 큽니다');
  expect(() => checkPdf('a.pdf', new TextEncoder().encode('<html>'))).toThrow('PDF 내용이 아닙니다');
  expect(isPdfHeader(new TextEncoder().encode('%PD'))).toBe(false);
});

test('이름 정리: 경로 부분과 경로 문자, 제어 문자를 지우고 .pdf 로 맞춘다', () => {
  expect(sanitizePdfName('../../etc/passwd.pdf')).toBe('passwd.pdf');
  expect(sanitizePdfName('C:\\Users\\me\\논문 초안.PDF')).toBe('논문 초안.pdf');
  expect(sanitizePdfName('a:b*c?d"e<f>g|h.pdf')).toBe('abcdefgh.pdf');
  expect(sanitizePdfName('  ..숨김.pdf  ')).toBe('숨김.pdf');
  expect(sanitizePdfName('\u0000\u0007.pdf')).toBe('paper.pdf');
  expect(sanitizePdfName('')).toBe('paper.pdf');
  expect(sanitizePdfName('noext')).toBe('noext.pdf');
  expect(sanitizePdfName(`${'x'.repeat(300)}.pdf`).length).toBe(124);
});

test('겹치는 이름은 번호를 붙이고, 저장은 references/ 아래', () => {
  const p = f.project();
  expect(savePdf(p.root, 'a.pdf', PDF)).toBe('references/a.pdf');
  expect(savePdf(p.root, 'a.pdf', PDF)).toBe('references/a-2.pdf');
  expect(savePdf(p.root, '/x/a.pdf', PDF)).toBe('references/a-3.pdf');
  expect(readFileSync(join(p.root, 'references/a-2.pdf'))).toEqual(Buffer.from(PDF));
  writeFileSync(join(p.root, 'references', 'b.pdf'), 'x');
  expect(uniqueName(join(p.root, 'references'), 'b.pdf')).toBe('b-2.pdf');
  expect(existsSync(join(p.root, 'references', 'b-2.pdf'))).toBe(false);
});

test('references/ 가 밖을 가리키는 링크거나 같은 이름의 링크가 있으면 따라가 쓰지 않는다', () => {
  const p = f.project();
  const outside = f.tempDir('ra-outside-');
  symlinkSync(outside, join(p.root, 'references'));
  expect(() => savePdf(p.root, 'a.pdf', PDF)).toThrow('references 가 링크라');
  expect(readdirSync(outside)).toEqual([]);

  const q = f.project('둘째');
  mkdirSync(join(q.root, 'references'));
  symlinkSync(join(outside, 'gone.pdf'), join(q.root, 'references/a.pdf'));
  expect(savePdf(q.root, 'a.pdf', PDF)).toBe('references/a-2.pdf');
  expect(readdirSync(outside)).toEqual([]);
});

test('참고 문헌 키는 영문 소문자, 숫자, 하이픈이고 겹치면 번호', () => {
  expect(referenceKey('Attention Is All You Need.pdf', new Set())).toBe('attention-is-all-you-need');
  expect(referenceKey('논문', new Set())).toBe('ref');
  expect(referenceKey('Vaswani2017', new Set(['vaswani2017']))).toBe('vaswani2017-2');
  expect(referenceKey('Vaswani2017', new Set(['vaswani2017', 'vaswani2017-2']))).toBe('vaswani2017-3');
});
