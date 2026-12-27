// 웹 페이지를 Markdown 으로 바꿀 때(`issue/web-page.ts`) 쓰는 만큼만 적는다. 서버의 타입 검사에는 브라우저의 DOM 타입이 없다.

declare module '@mixmark-io/domino' {
  export interface HtmlElement {
    readonly textContent: string | null;
    getAttribute(name: string): string | null;
    querySelector(selector: string): HtmlElement | null;
    querySelectorAll(selector: string): ArrayLike<HtmlElement>;
    remove(): void;
  }
  export interface HtmlDocument {
    readonly title: string;
    readonly body: HtmlElement | null;
    querySelectorAll(selector: string): ArrayLike<HtmlElement>;
  }
  export function createDocument(html: string): HtmlDocument;
}

declare module 'turndown' {
  import type { HtmlElement } from '@mixmark-io/domino';

  export type Plugin = (service: TurndownService) => void;
  export default class TurndownService {
    constructor(options: { headingStyle: 'atx'; codeBlockStyle: 'fenced'; bulletListMarker: '-'; hr: string });
    use(plugin: Plugin): this;
    addRule(name: string, rule: { filter: string; replacement: (content: string, node: HtmlElement) => string }): this;
    turndown(root: HtmlElement): string;
  }
}

declare module 'turndown-plugin-gfm' {
  import type { Plugin } from 'turndown';

  export const gfm: Plugin;
}
