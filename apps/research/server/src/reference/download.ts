import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import { deadline } from '@forgestead/agent-core/platform/deadline.ts';

import { isBlockedAddress } from './net-guard.ts';
import { isPdfHeader, MAX_PDF_BYTES, sanitizePdfName } from './pdf-file.ts';

/** 후보 PDF 내려받기의 상한(설계 5.4). */
export const DOWNLOAD_TIMEOUT_MS = 60_000;
export const MAX_REDIRECTS = 5;

export interface DownloadDeps {
  /** 기본 전역 fetch. 시험이 바꿔 끼운다. */
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** 호스트 이름 -> 주소들. 기본 `dns.lookup(host, { all: true })`. */
  readonly lookup?: (host: string) => Promise<readonly string[]>;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
}

export interface Downloaded {
  readonly bytes: Uint8Array;
  /** 정리한 파일 이름(`….pdf`). */
  readonly fileName: string;
  readonly finalUrl: string;
}

/** 내려받기를 거부한 이유(화면에 그대로 보인다). */
export class DownloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DownloadError';
  }
}

/**
 * PDF 주소를 받아 온다. 규칙(설계 5.4):
 * - `http`, `https` 만.
 * - 호스트를 DNS 로 푼 **모든** 주소가 공인 주소여야 한다(사설, 루프백, 링크 로컬 등은 거부). IP 로 적은 주소도 같다.
 * - 리다이렉트는 손으로 따라가며 5회까지, 매번 위 검사를 다시 한다.
 * - Content-Length 와 실제 받은 양 모두 100MB 이하.
 * - 내용이 `%PDF` 로 시작해야 한다.
 * - 전체 60초(core `deadline` — `AbortSignal.timeout` 은 Windows 의 Bun 에서 기다림을 풀지 않았다).
 *
 * 검사와 연결 사이에 DNS 가 바뀌는 경우(DNS 리바인딩)는 막지 못한다. 서버는 127.0.0.1 에만 붙고 받은 것은 PDF 머리를 검사한다.
 */
export async function downloadPdf(url: string, deps: DownloadDeps = {}): Promise<Downloaded> {
  const timeoutMs = deps.timeoutMs ?? DOWNLOAD_TIMEOUT_MS;
  const limit = deadline(timeoutMs);
  try {
    return await follow(url, deps, limit.signal);
  } catch (e) {
    if (limit.signal.aborted) {
      throw new DownloadError(`시간 안에 받지 못했습니다(${Math.round(timeoutMs / 1000)}초).`);
    }
    if (e instanceof DownloadError) {
      throw e;
    }
    throw new DownloadError(`받지 못했습니다: ${(e as Error).message}`);
  } finally {
    limit.clear();
  }
}

async function follow(start: string, deps: DownloadDeps, signal: AbortSignal): Promise<Downloaded> {
  const doFetch = deps.fetch ?? ((u: string, init: RequestInit) => fetch(u, init));
  const maxRedirects = deps.maxRedirects ?? MAX_REDIRECTS;
  let current = start;
  for (let hop = 0; ; hop++) {
    const url = await checkUrl(current, deps.lookup ?? defaultLookup);
    const res = await doFetch(url.href, { redirect: 'manual', signal, headers: { Accept: 'application/pdf,*/*;q=0.8' } });
    if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
      await res.body?.cancel().catch(() => undefined);
      if (hop >= maxRedirects) {
        throw new DownloadError(`리다이렉트가 너무 많습니다(${maxRedirects}회 넘음).`);
      }
      current = new URL(res.headers.get('location') ?? '', url).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new DownloadError(`서버가 ${res.status} 로 답했습니다.`);
    }
    const bytes = await readLimited(res, deps.maxBytes ?? MAX_PDF_BYTES);
    if (!isPdfHeader(bytes)) {
      throw new DownloadError('받은 내용이 PDF 가 아닙니다(%PDF 로 시작하지 않음).');
    }
    return { bytes, fileName: fileNameOf(res, url), finalUrl: url.href };
  }
}

async function checkUrl(raw: string, lookup: (host: string) => Promise<readonly string[]>): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DownloadError(`주소가 올바르지 않습니다: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new DownloadError(`http, https 주소만 받습니다: ${url.protocol}`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === '' || host.toLowerCase() === 'localhost' || host.toLowerCase().endsWith('.localhost')) {
    throw new DownloadError(`이 PC 나 내부망 주소는 받지 않습니다: ${host}`);
  }
  let addresses: readonly string[];
  if (isIP(host) !== 0) {
    addresses = [host];
  } else {
    try {
      addresses = await lookup(host);
    } catch (e) {
      throw new DownloadError(`호스트를 찾지 못했습니다: ${host} (${(e as Error).message})`);
    }
  }
  if (addresses.length === 0) {
    throw new DownloadError(`호스트를 찾지 못했습니다: ${host}`);
  }
  const blocked = addresses.find((a) => isBlockedAddress(a));
  if (blocked !== undefined) {
    throw new DownloadError(`이 PC 나 내부망 주소는 받지 않습니다: ${host} -> ${blocked}`);
  }
  return url;
}

async function defaultLookup(host: string): Promise<readonly string[]> {
  const found = await dnsLookup(host, { all: true, verbatim: true });
  return found.map((a) => a.address);
}

async function readLimited(res: Response, maxBytes: number): Promise<Uint8Array> {
  const tooBig = () => new DownloadError(`파일이 너무 큽니다(최대 ${Math.round(maxBytes / 1024 / 1024)}MB).`);
  const declared = Number(res.headers.get('content-length') ?? '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw tooBig();
  }
  if (res.body === null) {
    return new Uint8Array();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** 파일 이름: Content-Disposition 의 filename, 없으면 주소의 마지막 경로 조각. */
function fileNameOf(res: Response, url: URL): string {
  const disposition = res.headers.get('content-disposition') ?? '';
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(disposition);
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  let name = '';
  try {
    name = star?.[1] !== undefined ? decodeURIComponent(star[1].trim()) : (plain?.[1]?.trim() ?? '');
  } catch {
    name = plain?.[1]?.trim() ?? '';
  }
  if (name === '') {
    const last =
      url.pathname
        .split('/')
        .filter((s) => s !== '')
        .pop() ?? '';
    try {
      name = decodeURIComponent(last);
    } catch {
      name = last;
    }
  }
  return sanitizePdfName(name);
}
