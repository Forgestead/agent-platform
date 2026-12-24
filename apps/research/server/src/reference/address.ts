import { deadline } from '@forgestead/agent-core/platform/deadline.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

/** 주소로 문헌 추가(0.8.0): arXiv 번호나 DOI 를 읽어 서지 정보와 PDF 주소를 찾는다. */

export type Address = { readonly kind: 'arxiv'; readonly id: string } | { readonly kind: 'doi'; readonly doi: string };

/** 찾은 서지 정보. `pdfUrl` 이 없으면 링크만 넣는다. */
export interface Work {
  readonly title: string;
  readonly authors: readonly string[];
  readonly year: number | null;
  readonly venue: string | null;
  /** 논문 페이지(`https://arxiv.org/abs/…`, `https://doi.org/…`). */
  readonly url: string;
  readonly pdfUrl: string | null;
}

/** 서지 정보 묻기의 상한(core `deadline`). */
export const LOOKUP_TIMEOUT_MS = 20_000;
const ARXIV_API = 'https://export.arxiv.org/api/query';
const CROSSREF_API = 'https://api.crossref.org/works/';

/** 새 꼴(2401.12345, v 판 포함)과 옛 꼴(hep-th/9901001, cs.LG/0101001). */
const ARXIV_ID = /^((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[A-Z]{2})?\/\d{7}))(v\d+)?$/i;
const DOI = /^10\.\d{4,9}\/\S+$/;

/**
 * 사람이 적은 주소를 가른다: arXiv 번호(`2401.12345`, `arXiv:2401.12345v2`, `arxiv.org/abs/…`, `arxiv.org/pdf/….pdf`),
 * DOI(`10.1000/xyz`, `doi:…`, `https://doi.org/…`). arXiv 의 DOI(`10.48550/arXiv.…`)는 arXiv 로 본다.
 * 둘 다 아니면 이유를 담아 던진다.
 */
export function parseAddress(given: string): Address {
  let s = given.trim();
  if (s === '') {
    throw new InputError('arXiv 번호나 DOI를 입력해 주세요.');
  }
  s = s.replace(/^<|>$/g, '');
  const arxivUrl = /^(?:https?:\/\/)?(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?(?:[?#].*)?$/i.exec(s);
  if (arxivUrl?.[1] !== undefined) {
    return arxiv(arxivUrl[1], given);
  }
  const arxivPrefix = /^arxiv:\s*(.+)$/i.exec(s);
  if (arxivPrefix?.[1] !== undefined) {
    return arxiv(arxivPrefix[1], given);
  }
  const doiUrl = /^(?:https?:\/\/)?(?:dx\.)?doi\.org\/(.+)$/i.exec(s);
  const doiPrefix = /^doi:\s*(.+)$/i.exec(s);
  const doi = decodeDoi(doiUrl?.[1] ?? doiPrefix?.[1] ?? s);
  if (DOI.test(doi)) {
    const ax = /^10\.48550\/arxiv\.(.+)$/i.exec(doi);
    return ax?.[1] !== undefined ? arxiv(ax[1], given) : { kind: 'doi', doi };
  }
  if (ARXIV_ID.test(s)) {
    return arxiv(s, given);
  }
  throw new InputError(`arXiv 번호나 DOI로 읽을 수 없습니다: ${given.trim().slice(0, 200)}`);
}

/** 논문 페이지 주소에 든 arXiv 번호나 DOI(출판사 주소의 `/doi/10.…` 포함). 없으면 null. */
export function addressIn(url: string): Address | null {
  try {
    return parseAddress(url);
  } catch {
    const doi = /\/(10\.\d{4,9}\/[^?#]+)/.exec(url)?.[1];
    return doi === undefined ? null : { kind: 'doi', doi: decodeDoi(doi.replace(/\/+$/, '')) };
  }
}

function arxiv(id: string, given: string): Address {
  const m = ARXIV_ID.exec(id.trim());
  if (m?.[1] === undefined) {
    throw new InputError(`arXiv 번호로 읽을 수 없습니다: ${given.trim().slice(0, 200)}`);
  }
  return { kind: 'arxiv', id: `${m[1]}${m[2] ?? ''}` };
}

function decodeDoi(s: string): string {
  try {
    return decodeURIComponent(s.trim()).replace(/[.,;]+$/, '');
  } catch {
    return s.trim();
  }
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

/** 주소의 서지 정보를 묻는다(arXiv API, Crossref). 찾지 못하거나 응답이 이상하면 이유를 담아 던진다. */
export async function lookupWork(address: Address, fetchFn: FetchFn = (u, i) => fetch(u, i)): Promise<Work> {
  const limit = deadline(LOOKUP_TIMEOUT_MS);
  try {
    return address.kind === 'arxiv'
      ? await arxivWork(address.id, fetchFn, limit.signal)
      : await crossrefWork(address.doi, fetchFn, limit.signal);
  } catch (e) {
    if (limit.signal.aborted) {
      throw new InputError(`서지 정보를 시간 안에 받지 못했습니다(${LOOKUP_TIMEOUT_MS / 1000}초).`);
    }
    if (e instanceof InputError) {
      throw e;
    }
    throw new InputError(`서지 정보를 받지 못했습니다: ${(e as Error).message}`);
  } finally {
    limit.clear();
  }
}

async function arxivWork(id: string, fetchFn: FetchFn, signal: AbortSignal): Promise<Work> {
  const res = await fetchFn(`${ARXIV_API}?id_list=${encodeURIComponent(id)}&max_results=1`, {
    signal,
    headers: { Accept: 'application/atom+xml' },
  });
  if (!res.ok) {
    throw new InputError(`arXiv가 답하지 않았습니다(HTTP ${res.status}).`);
  }
  const xml = await res.text();
  const entry = /<entry>([\s\S]*?)<\/entry>/.exec(xml)?.[1];
  const title = entry === undefined ? '' : clean(tag(entry, 'title'));
  // 없는 번호는 오류 항목(제목 Error)이나 빈 결과로 온다
  if (entry === undefined || title === '' || /<id>[^<]*api\/errors/.test(entry)) {
    throw new InputError(`arXiv에 ${id}가 없습니다.`);
  }
  const authors = [...entry.matchAll(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/g)].map((m) => clean(m[1] ?? ''));
  const year = Number(/^(\d{4})/.exec(clean(tag(entry, 'published')))?.[1]);
  return {
    title,
    authors: authors.filter((a) => a !== ''),
    year: Number.isInteger(year) ? year : null,
    venue: 'arXiv',
    url: `https://arxiv.org/abs/${id}`,
    pdfUrl: `https://arxiv.org/pdf/${id}`,
  };
}

interface CrossrefMessage {
  readonly title?: readonly string[];
  readonly author?: readonly { readonly given?: string; readonly family?: string; readonly name?: string }[];
  readonly issued?: { readonly 'date-parts'?: readonly (readonly (number | null)[])[] };
  readonly 'container-title'?: readonly string[];
  readonly link?: readonly { readonly URL?: string; readonly 'content-type'?: string }[];
}

async function crossrefWork(doi: string, fetchFn: FetchFn, signal: AbortSignal): Promise<Work> {
  const res = await fetchFn(`${CROSSREF_API}${encodeURIComponent(doi)}`, { signal, headers: { Accept: 'application/json' } });
  if (res.status === 404) {
    throw new InputError(`Crossref에 DOI ${doi}가 없습니다.`);
  }
  if (!res.ok) {
    throw new InputError(`Crossref가 답하지 않았습니다(HTTP ${res.status}).`);
  }
  const body = (await res.json()) as { message?: CrossrefMessage };
  const m = body.message;
  const title = clean(m?.title?.[0] ?? '');
  if (m === undefined || title === '') {
    throw new InputError(`DOI ${doi}의 제목을 찾지 못했습니다.`);
  }
  const authors = (m.author ?? []).map((a) => clean(a.name ?? [a.given, a.family].filter(Boolean).join(' '))).filter((a) => a !== '');
  const year = m.issued?.['date-parts']?.[0]?.[0] ?? null;
  // 출판사가 PDF 로 적은 주소만 쓴다(받지 못하면 링크만으로 넣는다)
  const pdf = (m.link ?? []).find((l) => l['content-type'] === 'application/pdf' && /^https?:\/\//.test(l.URL ?? ''));
  return {
    title,
    authors,
    year: typeof year === 'number' && Number.isInteger(year) ? year : null,
    venue: clean(m['container-title']?.[0] ?? '') || null,
    url: `https://doi.org/${doi}`,
    pdfUrl: pdf?.URL ?? null,
  };
}

function tag(xml: string, name: string): string {
  return new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? '';
}

/** 공백을 접고 XML 엔티티와 태그를 푼다. */
function clean(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}
