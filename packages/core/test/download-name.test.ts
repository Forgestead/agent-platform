import { describe, expect, test } from 'bun:test';

import { contentDisposition, rfc5987, safeFileStem } from '../src/http/download-name.ts';

describe('내려받는 파일 이름', () => {
  test('파일 이름에 못 쓰는 글자를 바꾸고 앞뒤 빈칸과 점을 뗀다', () => {
    expect(safeFileStem(' ..연구: A/B "실험"\n.', 'report')).toBe('연구_ A_B _실험__');
    expect(safeFileStem(' . ', 'report')).toBe('report');
  });

  test('80자에서 자르되 글자를 쪼개지 않는다', () => {
    expect(safeFileStem('😀'.repeat(100), 'x')).toBe('😀'.repeat(80));
  });

  test("filename* 은 ' ( ) * 도 퍼센트로 적는다", () => {
    expect(rfc5987("가 (1)'*.md")).toBe('%EA%B0%80%20%281%29%27%2A.md');
  });

  test('머리글: 기본은 attachment, ASCII 이름은 줄 때만 넣는다', () => {
    expect(contentDisposition('가.md', { ascii: 'report.md' })).toBe(`attachment; filename="report.md"; filename*=UTF-8''%EA%B0%80.md`);
    expect(contentDisposition('a.png', { type: 'inline' })).toBe(`inline; filename*=UTF-8''a.png`);
    const type = new Headers({ 'Content-Disposition': contentDisposition('줄\r\n바꿈"') }).get('content-disposition');
    expect(type).toBe(`attachment; filename*=UTF-8''%EC%A4%84%0D%0A%EB%B0%94%EA%BF%88%22`);
  });

  test('ASCII 이름의 따옴표, 역슬래시, 한글, 줄바꿈은 _ 로 바꾼다', () => {
    expect(contentDisposition('a', { ascii: 'a"\\가\n.md' })).toBe(`attachment; filename="a____.md"; filename*=UTF-8''a`);
  });
});
