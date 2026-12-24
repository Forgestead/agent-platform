import { isMac, isSearchKey, SEARCH_HREF } from '../lib/search.ts';
import { snapshot, subscribe } from '../lib/store.ts';
import { current, shareTheme } from '../lib/theme.ts';
import { type RailItem, railItems, type RailUsage, railUsage } from './items.ts';
import css from './rail.css?inline';

/**
 * 왼쪽 메뉴. 틀의 화면과 플랫폼의 화면에 똑같이 들어간다. 플랫폼 문서에는 서버가 이 묶음을 부르는 줄을 넣는다
 * (`server/src/http/pages.ts`). 플랫폼의 스타일과 섞이지 않게 shadow DOM 안에 그리고, 바탕과 글자 색은 모든 화면이 같은 값으로
 * 두는 공통 토큰(core `tokens.css`)을 물려받는다. `--accent` 는 화면마다 다르므로 쓰지 않고, 플랫폼 칸은 자기 색(`--c`)으로 그린다. 가볍게 두려고 React 를 쓰지 않는다.
 */
const lastKey = (id: string): string => `forgestead-last-${id}`;

const readLast = (id: string): string | null => {
  const at = sessionStorage.getItem(lastKey(id));
  return at !== null && at.startsWith(`/${id}/`) ? at : null;
};

function link(item: RailItem): HTMLElement {
  const a = document.createElement('a');
  a.href = item.href;
  a.title = item.title;
  a.className = `it ${item.state}`;
  if (item.accent !== null) {
    a.style.setProperty('--c', item.accent[current()]);
  }
  if (item.current) {
    a.setAttribute('aria-current', 'page');
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', item.icon);
  svg.append(path);
  const label = document.createElement('span');
  label.className = 'l';
  label.textContent = item.label;
  a.append(svg, label);
  if (item.count > 0 || item.state !== 'on') {
    const mark = document.createElement('span');
    mark.className = item.count > 0 ? 'n' : 'dot';
    mark.textContent = item.count > 99 ? '99+' : item.count > 0 ? String(item.count) : '';
    a.append(mark);
  }
  return a;
}

function gauge(u: RailUsage): HTMLElement {
  const a = document.createElement('a');
  a.href = '/';
  a.title = u.title;
  a.setAttribute('aria-label', u.title);
  a.className = `use ${u.level}`;
  const value = document.createElement('b');
  value.textContent = `${u.percent}%`;
  const bar = document.createElement('span');
  bar.className = 'bar';
  const fill = document.createElement('i');
  fill.style.width = `${u.percent}%`;
  bar.append(fill);
  a.append(value, bar);
  return a;
}

class Rail extends HTMLElement {
  #drawn = '';
  #nav!: HTMLElement;

  connectedCallback(): void {
    const root = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = css;
    this.#nav = document.createElement('nav');
    this.#nav.setAttribute('aria-label', '메뉴');
    root.append(style, this.#nav);
    subscribe(() => this.#draw());
    new MutationObserver(() => this.#draw()).observe(document.documentElement, { attributeFilter: ['data-theme'] });
    window.addEventListener('popstate', () => this.#draw());
    // 플랫폼의 화면은 문서를 새로 읽지 않고 옮겨 다닌다. 메뉴를 누르기 바로 전의 주소를 적는다
    window.addEventListener('pagehide', () => {
      const id = location.pathname.split('/')[1] ?? '';
      if (document.querySelector('meta[name="shell-base"]') !== null) {
        sessionStorage.setItem(lastKey(id), location.pathname + location.search + location.hash);
      }
    });
    window.addEventListener('keydown', (e) => {
      if (!e.defaultPrevented && isSearchKey(e, isMac())) {
        e.preventDefault();
        // 검색 화면에서는 그 화면이 검색 칸으로 옮긴다
        if (location.pathname !== SEARCH_HREF) {
          location.assign(SEARCH_HREF);
        }
      }
    });
    this.#draw();
  }

  #draw(): void {
    const { view, offline } = snapshot();
    const items = railItems(view, location.pathname, readLast);
    // 바뀐 것이 없으면 그대로 둔다(누르는 중이거나 초점이 있는 칸을 갈아 끼우지 않게)
    const usage = railUsage(view, Date.now());
    const key = JSON.stringify([items, usage, offline, current()]);
    if (key === this.#drawn) {
      return;
    }
    const focused = (this.shadowRoot!.activeElement as HTMLAnchorElement | null)?.title;
    this.#drawn = key;
    const gap = document.createElement('span');
    gap.className = 'gap';
    const lost = document.createElement('span');
    lost.className = 'lost';
    lost.textContent = offline ? '연결 끊김' : '';
    lost.setAttribute('role', 'status');
    this.#nav.replaceChildren(...items.top.map(link), gap, lost, ...(usage === null ? [] : [gauge(usage)]), ...items.bottom.map(link));
    if (focused !== undefined) {
      [...this.#nav.querySelectorAll('a')].find((a) => a.title === focused)?.focus();
    }
  }
}

// 플랫폼이 따로 띄운 작은 창(작업 공간의 별도 창)에는 넣지 않는다. 문서 머리의 스크립트가 표시를 정한다
if ('shell' in document.documentElement.dataset) {
  shareTheme();
  customElements.define('forgestead-rail', Rail);
  document.body.prepend(document.createElement('forgestead-rail'));
}
