import { describe, expect, test } from 'bun:test';

import { esc, inline, isLong, mdLite } from '../src/lib/md-lite.ts';

describe('md-lite', () => {
  test('모든 글을 이스케이프한다', () => {
    expect(esc('<b>"x" & \'y\'</b>')).toBe('&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;');
    const html = mdLite('<script>alert(1)</script>\n<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
  });

  test('링크는 http(s) 만', () => {
    expect(inline('[논문](https://arxiv.org/abs/1)')).toContain('<a href="https://arxiv.org/abs/1"');
    expect(inline('[x](javascript:alert(1))')).not.toContain('<a');
    expect(inline('see https://example.com/a')).toContain('<a href="https://example.com/a"');
  });

  test('링크 글이 주소여도 두 번 감싸지 않는다', () => {
    const html = inline('[https://a.org](https://a.org)');
    expect(html.match(/<a /g)?.length).toBe(1);
  });

  test('꾸밈과 코드', () => {
    expect(inline('**굵게** 와 *기울임*')).toBe('<b>굵게</b> 와 <i>기울임</i>');
    expect(inline('`a**b**`')).toBe('<code>a**b**</code>');
  });

  test('제목, 목록, 표, 코드 블록', () => {
    const html = mdLite('## 방법\n- 하나\n- 둘\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nx < y\n```');
    // 카드 안에 들어가므로 한 단계 내려 그린다(## -> h3)
    expect(html).toContain('<h3>방법</h3>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>하나</li>');
    expect(html).toContain('<table');
    expect(html).toContain('<td>1</td>');
    expect(html).toContain('x &lt; y');
  });

  test('HTML 주석은 그리지 않는다', () => {
    const html = mdLite('<!-- 서버가 만든 파일 -->\n# 제목\n본문');
    expect(html).not.toContain('서버가 만든');
    expect(html).not.toContain('&lt;!--');
    expect(html).toContain('본문');
  });

  test('긴 글 판정', () => {
    expect(isLong('a\n'.repeat(12))).toBe(true);
    expect(isLong('x'.repeat(800))).toBe(true);
    expect(isLong('짧은 답')).toBe(false);
  });
});
