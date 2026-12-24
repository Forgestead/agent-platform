/** 플랫폼이 검색에 답할 때 쓴다: 기록을 검색어와 맞춰 보고, 줄 세우고, 약속의 상한에 맞춰 자른다. */
import { clip } from './build.ts';
import { CONTRACT_VERSION } from './manifest.ts';
import { PLACE_MAX, TITLE_MAX } from './parse.ts';
import { fold, HITS_MAX, type SearchHit, type SearchResult, searchTerms, SNIPPET_MAX } from './search.ts';

/** 뒤질 기록 하나 */
export interface SearchDoc extends Omit<SearchHit, 'snippet' | 'at'> {
  readonly at: Date;
  /** 제목과 자리 말고 더 뒤질 글. 앞의 것부터 미리 보기로 쓴다. */
  readonly texts: readonly (string | null | undefined)[];
}

export function buildSearch(query: string, docs: Iterable<SearchDoc>): SearchResult {
  const terms = searchTerms(query);
  const found: { readonly doc: SearchDoc; readonly inTitle: boolean }[] = [];
  if (terms.length > 0) {
    for (const doc of docs) {
      const title = fold(doc.title);
      const inTitle = terms.every((t) => title.includes(t));
      if (inTitle || includesAll([doc.title, doc.place, ...doc.texts], terms)) {
        found.push({ doc, inTitle });
      }
    }
  }
  found.sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.doc.at.getTime() - a.doc.at.getTime());
  return {
    contract: CONTRACT_VERSION,
    total: found.length,
    hits: found.slice(0, HITS_MAX).map(({ doc: { texts, at, ...doc } }) => ({
      ...doc,
      title: clip(doc.title, TITLE_MAX),
      place: doc.place === null || doc.place.trim() === '' ? null : clip(doc.place, PLACE_MAX),
      snippet: snippetOf(texts, terms),
      at: at.toISOString(),
    })),
  };
}

function includesAll(texts: readonly (string | null | undefined)[], terms: readonly string[]): boolean {
  const all = fold(texts.filter((t) => typeof t === 'string').join('\n'));
  return terms.every((t) => all.includes(t));
}

/** 검색어가 가장 많이 든 글에서, 먼저 나온 자리의 앞뒤를 한 줄로. */
function snippetOf(texts: SearchDoc['texts'], terms: readonly string[]): string | null {
  let best: { readonly text: string; readonly count: number } | null = null;
  for (const raw of texts) {
    if (typeof raw === 'string' && raw !== '') {
      const folded = fold(raw);
      const count = terms.filter((t) => folded.includes(t)).length;
      if (count > (best?.count ?? 0)) {
        best = { text: raw, count };
      }
    }
  }
  const line = best === null ? '' : plain(best.text.normalize('NFC'));
  if (line === '') {
    return null;
  }
  const lower = line.toLowerCase();
  const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), line.length);
  const start = at === line.length || at <= 40 ? 0 : at - 40;
  const cut = line.slice(start).replace(/^[\uDC00-\uDFFF]/, '');
  return clip(start === 0 ? cut : `…${cut}`, SNIPPET_MAX);
}

/** 마크다운의 제목, 목록, 굵게, 코드 표시를 뺀 한 줄 */
function plain(text: string): string {
  return text
    .replace(/^[ \t]*(?:#{1,6}|>|[-*+]|```\w*)(?=\s|$)/gm, '')
    .replace(/\*\*|`+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
