import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';

import { cleanFileName, MAX_NAME_LENGTH, uniqueFileName } from '../src/upload/file-names.ts';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('파일 이름 정리', () => {
  test('경로를 떼고 경로 문자를 지운다', () => {
    expect(cleanFileName('../../etc/passwd.pdf')).toBe('passwd.pdf');
    expect(cleanFileName('C:\\Users\\me\\발표.pptx')).toBe('발표.pptx');
    expect(cleanFileName('a<b>c:d"e|f?g*h.png')).toBe('abcdefgh.png');
  });

  test('제어 문자를 지우고 앞뒤 점·공백을 뗀다', () => {
    expect(cleanFileName('  ..숨김\u0000\u001f.md. ')).toBe('숨김.md');
    expect(cleanFileName('여러   칸\t이름.txt')).toBe('여러 칸 이름.txt');
  });

  test('확장자는 소문자로, 이름이 비면 file', () => {
    expect(cleanFileName('Deck.PPTX')).toBe('Deck.pptx');
    expect(cleanFileName('///.pdf')).toBe('file.pdf');
    expect(cleanFileName('')).toBe('file');
  });

  test('Windows 예약 이름은 앞에 밑줄', () => {
    expect(cleanFileName('con.txt')).toBe('_con.txt');
    expect(cleanFileName('LPT1.md')).toBe('_LPT1.md');
    expect(cleanFileName('console.md')).toBe('console.md');
  });

  test('한글 이름은 NFC 로 맞춘다', () => {
    expect(cleanFileName('\u1112\u1161\u11ab.pdf')).toBe('한.pdf');
  });

  test('너무 긴 이름은 확장자를 남기고 자른다', () => {
    const long = `${'가'.repeat(300)}.pdf`;
    const cleaned = cleanFileName(long);
    expect(cleaned.length).toBe(MAX_NAME_LENGTH);
    expect(cleaned.endsWith('.pdf')).toBe(true);
  });
});

describe('겹침 번호', () => {
  function dir(): string {
    const d = mkdtempSync(join(tmpdir(), 'video-names-'));
    dirs.push(d);
    return d;
  }

  test('없으면 그대로, 있으면 (2), (3) …', () => {
    const d = dir();
    expect(uniqueFileName(d, '발표.pptx')).toBe('발표.pptx');
    writeFileSync(join(d, '발표.pptx'), '');
    expect(uniqueFileName(d, '발표.pptx')).toBe('발표 (2).pptx');
    writeFileSync(join(d, '발표 (2).pptx'), '');
    expect(uniqueFileName(d, '발표.pptx')).toBe('발표 (3).pptx');
  });

  test('대소문자만 다른 이름도 겹친 것으로 본다(macOS·Windows)', () => {
    const d = dir();
    writeFileSync(join(d, 'Deck.pdf'), '');
    expect(uniqueFileName(d, 'deck.pdf')).toBe('deck (2).pdf');
  });

  test('추출한 텍스트 파일(<파일>.md)과도 겹치지 않게 한다', () => {
    const d = dir();
    writeFileSync(join(d, 'a.pptx.md'), '');
    expect(uniqueFileName(d, 'a.pptx', ['.md'])).toBe('a (2).pptx');
  });

  test('폴더가 없으면 그대로', () => {
    expect(uniqueFileName(join(dir(), 'none'), 'a.md')).toBe('a.md');
  });
});
