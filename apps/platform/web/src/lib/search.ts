import { fold } from '@forgestead/contract/search.ts';

export const SEARCH_HREF = '/search';

/** 검색 화면의 주소. 결과를 열었다가 돌아오면 같은 검색어로 다시 찾게 주소에 둔다. */
export function searchHref(query: string): string {
  const q = query.trim();
  return q === '' ? SEARCH_HREF : `${SEARCH_HREF}?q=${encodeURIComponent(q)}`;
}

type Key = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing'>;

export const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);

/** 어느 화면에서나 검색을 여는 글쇠: 맥은 ⌘K, 그 밖은 Ctrl+K. 맥의 Ctrl+K 는 입력 칸에서 줄 끝까지 지우는 글쇠라 쓰지 않는다. */
export function isSearchKey(e: Key, mac: boolean): boolean {
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  return mod && !e.altKey && !e.shiftKey && !e.isComposing && (e.code === 'KeyK' || e.key.toLowerCase() === 'k');
}

export const searchKeyLabel = (mac: boolean): string => (mac ? '⌘K' : 'Ctrl+K');

export interface Piece {
  readonly text: string;
  readonly hit: boolean;
}

/** 글을 검색어가 있는 조각과 없는 조각으로 나눈다. 겹치거나 맞닿은 검색어는 한 조각이다. */
export function pieces(raw: string, terms: readonly string[]): Piece[] {
  const text = raw.normalize('NFC');
  const folded = fold(text);
  const hit = new Array<boolean>(text.length).fill(false);
  // 소문자로 바꾸며 길이가 달라지는 글자가 있으면 자리가 어긋난다. 그때는 표시하지 않는다
  for (const term of folded.length === text.length ? terms : []) {
    for (let i = folded.indexOf(term); term !== '' && i >= 0; i = folded.indexOf(term, i + term.length)) {
      hit.fill(true, i, i + term.length);
    }
  }
  const out: Piece[] = [];
  for (let from = 0; from < text.length;) {
    let to = from + 1;
    while (to < text.length && hit[to] === hit[from]) {
      to += 1;
    }
    out.push({ text: text.slice(from, to), hit: hit[from]! });
    from = to;
  }
  return out;
}
