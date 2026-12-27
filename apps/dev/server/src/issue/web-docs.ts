import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { type DownloadDeps, DownloadError, downloadPublic } from '@forgestead/agent-core/http/public-download.ts';
import { log } from '@forgestead/agent-core/log.ts';

import type { WebDocView } from '../api/settings.ts';
import { isWebText, webPage } from './web-page.ts';

/** 이보다 오래된 페이지는 이슈를 시작할 때 다시 받는다. */
export const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
/** 받지 못한 페이지를 다시 시도하는 간격. 이슈의 실행마다 기다리지 않게 한다. */
export const RETRY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 20_000;
const BYTES_MAX = 5 * 1024 * 1024;
const ACCEPT = 'text/html,application/xhtml+xml,text/markdown;q=0.9,text/plain;q=0.8';

export interface WebDocsDeps extends Pick<DownloadDeps, 'fetch' | 'lookup'> {
  /** 받은 문서를 둘 폴더(작업 디렉터리 아래). 저장소 밖이라 커밋에 섞이지 않는다. */
  readonly root: string;
  readonly now?: () => number;
}

/** 폴더에 `<해시>.json` 으로 저장한다. */
interface Saved {
  readonly url: string;
  /** 마지막으로 시도한 시각과, 실패했으면 그 이유. */
  readonly triedAt: number;
  readonly error: string | null;
  /** 마지막으로 받은 내용. 받은 적이 없으면 null. */
  readonly page: { readonly title: string; readonly markdown: string; readonly fetchedAt: number } | null;
}

export interface WebDoc {
  readonly url: string;
  readonly title: string;
  readonly markdown: string;
  readonly fetchedAt: number;
}

/** 프로젝트 설정의 「참고 문서」에 적은 웹 주소. 한 주소에 한 페이지만 받고 링크를 따라가지 않는다. */
export class WebDocs {
  readonly #d: WebDocsDeps;
  readonly #running = new Map<string, Promise<Saved>>();

  constructor(deps: WebDocsDeps) {
    this.#d = deps;
  }

  /** 오래됐거나 없는 것을 받은 뒤 읽을 수 있는 문서와 받지 못한 이유를 돌려준다. 다시 받기에 실패하면 이전 내용을 쓴다. */
  async ready(urls: readonly string[]): Promise<{ readonly docs: WebDoc[]; readonly problems: string[] }> {
    const docs: WebDoc[] = [];
    const problems: string[] = [];
    for (const s of await Promise.all(urls.map((url) => this.#current(url)))) {
      if (s.page !== null) {
        docs.push({ url: s.url, ...s.page });
      }
      if (s.error !== null) {
        problems.push(`${s.url}: ${s.error}${s.page === null ? '' : ` ${day(s.page.fetchedAt)}에 받은 내용을 사용합니다.`}`);
      }
    }
    return { docs, problems };
  }

  /** 저장된 상태만 읽는다. */
  async view(urls: readonly string[]): Promise<WebDocView[]> {
    return (await Promise.all(urls.map(async (url) => (await this.#read(url)) ?? empty(url)))).map(viewOf);
  }

  /** 모두 지금 다시 받는다. */
  async refresh(urls: readonly string[]): Promise<WebDocView[]> {
    return (await Promise.all(urls.map((url) => this.#fetch(url)))).map(viewOf);
  }

  /** 어느 프로젝트에도 없는 주소의 문서를 지운다. */
  async keepOnly(urls: readonly string[]): Promise<void> {
    const keep = new Set(urls.map(fileOf));
    for (const name of await readdir(this.#d.root).catch(() => [])) {
      if (name.endsWith('.json') && !keep.has(name)) {
        await rm(join(this.#d.root, name), { force: true }).catch(() => undefined);
      }
    }
  }

  async #current(url: string): Promise<Saved> {
    const saved = await this.#read(url);
    const now = this.#now();
    const wait = saved?.error == null ? FRESH_MS : RETRY_MS;
    return saved !== null && now - saved.triedAt < wait ? saved : this.#fetch(url);
  }

  #fetch(url: string): Promise<Saved> {
    const running = this.#running.get(url);
    if (running !== undefined) {
      return running;
    }
    const started = this.#download(url).finally(() => this.#running.delete(url));
    this.#running.set(url, started);
    return started;
  }

  async #download(url: string): Promise<Saved> {
    const before = await this.#read(url);
    const triedAt = this.#now();
    let saved: Saved;
    try {
      const { fetch, lookup } = this.#d;
      const file = await downloadPublic(url, {
        accept: ACCEPT,
        timeoutMs: TIMEOUT_MS,
        maxBytes: BYTES_MAX,
        ...(fetch === undefined ? {} : { fetch }),
        ...(lookup === undefined ? {} : { lookup }),
      });
      if (file.url.protocol !== 'https:') {
        throw new DownloadError('암호화하지 않는 주소(http)로 연결되는 페이지는 받지 않습니다.');
      }
      const type = file.headers.get('content-type');
      if (!isWebText(type)) {
        throw new DownloadError('웹 페이지나 텍스트 문서가 아닙니다.');
      }
      const page = webPage(file.bytes, type, file.url);
      if (page === null) {
        throw new DownloadError('본문을 찾지 못했습니다. 로그인이 필요하거나 스크립트로 그리는 페이지일 수 있습니다.');
      }
      saved = { url, triedAt, error: null, page: { ...page, fetchedAt: triedAt } };
    } catch (e) {
      const error = e instanceof DownloadError ? e.message : `문서로 바꾸지 못했습니다: ${(e as Error).message}`;
      saved = { url, triedAt, error, page: before?.page ?? null };
    }
    try {
      await mkdir(this.#d.root, { recursive: true });
      const file = join(this.#d.root, fileOf(url));
      await writeFile(`${file}.tmp`, JSON.stringify(saved), 'utf8');
      await rename(`${file}.tmp`, file);
    } catch (e) {
      log.warn(`웹 문서를 저장하지 못했습니다: ${(e as Error).message}`);
    }
    return saved;
  }

  async #read(url: string): Promise<Saved | null> {
    try {
      const saved = JSON.parse(await readFile(join(this.#d.root, fileOf(url)), 'utf8')) as Saved;
      return saved.url === url && typeof saved.triedAt === 'number' ? saved : null;
    } catch {
      return null;
    }
  }

  #now(): number {
    return this.#d.now?.() ?? Date.now();
  }
}

/** 인덱스와 함께 둘 파일의 이름과 내용. 이름만 보고도 어느 주소인지 알 수 있게 한다. */
export function webDocFile(doc: WebDoc): { readonly name: string; readonly text: string } {
  const { hostname, pathname } = new URL(doc.url);
  const readable = `${hostname}${pathname}`.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
  const one = (s: string) => JSON.stringify(s.replace(/\s+/g, ' ').trim());
  return {
    name: `${readable.slice(0, 80)}-${hashOf(doc.url).slice(0, 6)}.md`,
    text: `---\ntitle: ${one(doc.title)}\ndescription: ${one(`웹 문서 ${doc.url} (${day(doc.fetchedAt)}에 받음)`)}\n---\n\n${doc.markdown}\n`,
  };
}

const hashOf = (url: string): string => new Bun.CryptoHasher('sha256').update(url).digest('hex').slice(0, 32);
const fileOf = (url: string): string => `${hashOf(url)}.json`;
const empty = (url: string): Saved => ({ url, triedAt: 0, error: null, page: null });
const day = (at: number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function viewOf(s: Saved): WebDocView {
  return {
    url: s.url,
    title: s.page?.title ?? null,
    chars: s.page?.markdown.length ?? 0,
    fetchedAt: s.page === null ? null : new Date(s.page.fetchedAt).toISOString(),
    error: s.error,
  };
}
