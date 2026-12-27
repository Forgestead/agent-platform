import { createDocument, type HtmlDocument, type HtmlElement } from '@mixmark-io/domino';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

/** 받은 웹 페이지의 본문을 Markdown 으로 바꾼다. 스크립트는 돌리지 않는다. */

export interface WebPage {
  readonly title: string;
  readonly markdown: string;
}

/** 본문이 이보다 짧으면 로그인 화면이거나 스크립트로 그리는 페이지로 본다. */
const TEXT_MIN = 200;
const MARKDOWN_MAX = 500_000;
const JUNK = 'script,style,noscript,template,iframe,svg,canvas,nav,form,button,input,select,dialog,[hidden],[aria-hidden="true"]';
/** 본문을 따로 찾지 못해 페이지 전체를 쓸 때만 뺀다. 본문 안의 `aside` 는 주의 상자일 수 있다. */
const FRAME = 'header,footer,aside';

/** 읽을 본문이 없으면 null. */
export function webPage(bytes: Uint8Array, contentType: string | null, url: URL): WebPage | null {
  const type = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
  const text = decode(bytes, contentType);
  if (type === 'text/markdown' || type === 'text/plain' || (type === '' && !/<html|<!doctype/i.test(text.slice(0, 2_000)))) {
    const body = text.trim();
    return body === '' ? null : { title: /^#\s+(.+)$/m.exec(body)?.[1]?.trim() ?? lastPart(url), markdown: cut(body) };
  }
  return fromHtml(text, url);
}

/** 받을 수 있는 형식인가. 서버가 형식을 알리지 않으면 내용으로 본다. */
export const isWebText = (contentType: string | null): boolean =>
  /^\s*(text\/(html|markdown|plain)|application\/xhtml\+xml)?\s*(;|$)/i.test(contentType ?? '');

function fromHtml(html: string, url: URL): WebPage | null {
  const doc = createDocument(html);
  for (const el of Array.from(doc.querySelectorAll(JUNK))) {
    el.remove();
  }
  const body = doc.body;
  if (body === null) {
    return null;
  }
  let root = mainOf(doc);
  if (root === null) {
    for (const el of Array.from(body.querySelectorAll(FRAME))) {
      el.remove();
    }
    root = body;
  }
  if (length(root) < TEXT_MIN) {
    return null;
  }
  const h1 = clean(root.querySelector('h1')?.textContent ?? '');
  const title = h1 || clean(doc.title) || lastPart(url);
  const markdown = converter(url)
    .turndown(root)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title, markdown: cut(markdown) };
}

function mainOf(doc: HtmlDocument): HtmlElement | null {
  const articles = doc.querySelectorAll('article');
  const found = [
    ...(articles.length === 1 ? [articles[0]!] : []),
    ...Array.from(doc.querySelectorAll('main')),
    ...Array.from(doc.querySelectorAll('[role="main"]')),
  ];
  return found.find((el) => length(el) >= TEXT_MIN) ?? null;
}

function converter(url: URL): TurndownService {
  const service = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-', hr: '---' });
  service.use(gfm);
  service.addRule('image', { filter: 'img', replacement: (_, node) => clean(node.getAttribute('alt') ?? '') });
  service.addRule('link', {
    filter: 'a',
    replacement: (content, node) => {
      const text = content.trim();
      // 제목 옆의 고정 링크(「#」, 「¶」, 보이지 않는 글자)
      if (/^[#¶§\u200B\s]*$/.test(text)) {
        return '';
      }
      const href = absolute(node.getAttribute('href'), url);
      return href === null || text.includes('\n') ? content : `[${text}](${href})`;
    },
  });
  return service;
}

/** 같은 페이지 안의 링크와 `http(s)` 가 아닌 링크는 글만 남긴다. */
function absolute(href: string | null, base: URL): string | null {
  if (href === null || href.startsWith('#')) {
    return null;
  }
  try {
    const to = new URL(href, base);
    return to.protocol === 'http:' || to.protocol === 'https:' ? to.href : null;
  } catch {
    return null;
  }
}

/** 문자셋: 응답 헤더, 문서의 `<meta>`, 없으면 UTF-8. 옛 한국어 페이지는 EUC-KR 이 많다. */
function decode(bytes: Uint8Array, contentType: string | null): string {
  const named = /charset\s*=\s*["']?([\w-]+)/i;
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 2_048));
  const charset = named.exec(contentType ?? '')?.[1] ?? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset as ConstructorParameters<typeof TextDecoder>[0]).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

const clean = (s: string): string => s.replace(/[\s\u200B]+/g, ' ').trim();
const length = (el: HtmlElement): number => clean(el.textContent ?? '').length;
const lastPart = (url: URL): string => url.pathname.split('/').filter(Boolean).at(-1) ?? url.hostname;
const cut = (s: string): string => (s.length > MARKDOWN_MAX ? `${s.slice(0, MARKDOWN_MAX)}\n\n(길어서 뒤를 생략함)` : s);
