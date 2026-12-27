import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { FRESH_MS, RETRY_MS, webDocFile, WebDocs } from '../src/issue/web-docs.ts';
import { isWebText, webPage } from '../src/issue/web-page.ts';

const LONG = '날짜는 ISO 8601로 적는다. '.repeat(20);
const URL_A = new URL('https://docs.example/guide/dates');
const html = (body: string, head = '<title>날짜 | 안내</title>') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const page = (text: string, type: string | null = 'text/html; charset=utf-8') => webPage(new TextEncoder().encode(text), type, URL_A);

describe('웹 페이지를 Markdown으로', () => {
  test('본문만 남기고 제목, 목록, 코드, 표, 링크를 옮긴다', () => {
    const got = page(
      html(`<header>사이트 머리</header><nav>메뉴</nav><main><h1>날짜 <a class="header-anchor" href="#d">#</a></h1><p>${LONG}</p>
        <aside>주의 상자</aside><h2>코드</h2><pre><code class="language-java">int a = 1;\nint b = 2;</code></pre>
        <ul><li>하나</li><li><a href="../api?x=1">API</a>와 <a href="javascript:alert(1)">나쁜 링크</a></li></ul>
        <table><thead><tr><th>이름</th><th>값</th></tr></thead><tbody><tr><td>a</td><td>1</td></tr></tbody></table>
        <img src="data:image/png;base64,AAAA" alt="그림 설명"><script>alert(1)</script></main><footer>바닥</footer>`),
    )!;
    expect(got.title).toBe('날짜 #');
    expect(got.markdown).toStartWith('# 날짜');
    expect(got.markdown).toContain('주의 상자');
    expect(got.markdown).toContain('```java\nint a = 1;\nint b = 2;\n```');
    expect(got.markdown).toContain('[API](https://docs.example/api?x=1)와 나쁜 링크');
    expect(got.markdown).toContain('| 이름 | 값 |\n| --- | --- |\n| a | 1 |');
    expect(got.markdown).toContain('그림 설명');
    for (const gone of ['사이트 머리', '메뉴', '바닥', 'alert', 'base64']) {
      expect(got.markdown).not.toContain(gone);
    }
  });

  test('본문 표시가 없으면 페이지에서 머리와 바닥만 뺀다. 글이 거의 없으면 받지 않는다', () => {
    const got = page(html(`<header>머리</header><div><p>${LONG}</p></div><footer>바닥</footer>`))!;
    expect(got.title).toBe('날짜 | 안내');
    expect(got.markdown).toBe(LONG.trim());
    expect(page(html('<div id="app"></div><noscript>스크립트를 켜 주세요</noscript>'))).toBeNull();
  });

  test('EUC-KR 페이지와 텍스트 문서', () => {
    const bytes = [
      ...Buffer.from('<html><head><meta charset="euc-kr"></head><body><h1>'),
      0xc7,
      0xd1,
      0xb1,
      0xdb,
      ...Buffer.from(`</h1><p>${'a b '.repeat(80)}</p></body></html>`),
    ];
    expect(webPage(new Uint8Array(bytes), 'text/html', URL_A)!.title).toBe('한글');
    expect(page('소개\n# 규칙\n짧은 글', 'text/markdown')).toEqual({ title: '규칙', markdown: '소개\n# 규칙\n짧은 글' });
    expect(page('제목 없음', 'text/plain')!.title).toBe('dates');
    expect(['text/html', 'text/html; charset=x', null, 'text/plain', 'application/xhtml+xml'].map(isWebText)).toEqual(Array(5).fill(true));
    expect(['application/pdf', 'image/png', 'text/css'].map(isWebText)).toEqual([false, false, false]);
  });
});

describe('웹 문서 보관', () => {
  let root: string;
  let now: number;
  let answer: () => Response;
  let asked: string[];
  let docs: WebDocs;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'web-docs-'));
    now = new Date(2026, 11, 20, 12).getTime();
    asked = [];
    answer = () => new Response(html(`<main><h1>규칙</h1><p>${LONG}</p></main>`), { headers: { 'content-type': 'text/html' } });
    docs = new WebDocs({
      root,
      now: () => now,
      lookup: async (host) => [host === 'intra.example' ? '10.0.0.5' : '93.184.216.34'],
      fetch: async (url) => (asked.push(url), answer()),
    });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const A = 'https://docs.example/a';

  test('한 번 받으면 7일 동안 다시 받지 않는다', async () => {
    expect(await docs.view([A])).toEqual([{ url: A, title: null, chars: 0, fetchedAt: null, error: null }]);
    const [first, second] = await Promise.all([docs.ready([A]), docs.ready([A])]);
    expect(first.docs[0]).toMatchObject({ url: A, title: '규칙', fetchedAt: now });
    expect(second.docs).toHaveLength(1);
    now += FRESH_MS - 1;
    await docs.ready([A]);
    expect(asked).toHaveLength(1);
    now += 1;
    await docs.ready([A]);
    expect(asked).toHaveLength(2);
  });

  test('다시 받지 못하면 이전 내용을 쓰고, 한 시간 동안은 다시 시도하지 않는다', async () => {
    await docs.ready([A]);
    answer = () => new Response('', { status: 503 });
    now += FRESH_MS;
    const got = await docs.ready([A]);
    expect(got.docs[0]!.title).toBe('규칙');
    expect(got.problems).toEqual([`${A}: 서버가 503로 답했습니다. 2026-12-20에 받은 내용을 사용합니다.`]);
    now += RETRY_MS - 1;
    await docs.ready([A]);
    expect(asked).toHaveLength(2);
    answer = () => new Response('# 새 규칙', { headers: { 'content-type': 'text/markdown' } });
    expect((await docs.refresh([A]))[0]).toMatchObject({ title: '새 규칙', error: null });
  });

  test('내부망, 문서가 아닌 것, 빈 화면은 이유를 남긴다', async () => {
    const why = async (url: string) => (await docs.refresh([url]))[0]!.error;
    expect(await why('https://intra.example/a')).toContain('내부망');
    expect(asked).toEqual([]);
    const ok = answer;
    answer = () => (asked.length === 1 ? new Response(null, { status: 302, headers: { location: 'http://docs.example/a' } }) : ok());
    expect(await why(A)).toContain('http');
    answer = () => new Response('%PDF', { headers: { 'content-type': 'application/pdf' } });
    expect(await why(A)).toBe('웹 페이지나 텍스트 문서가 아닙니다.');
    answer = () => new Response(html('<div id="app"></div>'), { headers: { 'content-type': 'text/html' } });
    expect(await why(A)).toContain('본문을 찾지 못했습니다');
  });

  test('쓰지 않는 주소의 문서를 지운다', async () => {
    await docs.refresh([A, 'https://docs.example/b']);
    await docs.keepOnly([A]);
    expect(readdirSync(root)).toHaveLength(1);
    expect((await docs.view([A]))[0]!.title).toBe('규칙');
  });

  test('파일 이름은 주소를 알아볼 수 있고 겹치지 않는다', () => {
    const doc = { title: '가\n---\nx', markdown: '본문', fetchedAt: now };
    const a = webDocFile({ ...doc, url: 'https://docs.example/guide/날짜?x=1' });
    const b = webDocFile({ ...doc, url: 'https://docs.example/guide/날짜?x=2' });
    expect(a.name).toMatch(/^docs\.example-guide-[\w-]+-[0-9a-f]{6}\.md$/);
    expect(a.name).not.toBe(b.name);
    expect(a.text).toStartWith('---\ntitle: "가 --- x"\n');
  });
});
