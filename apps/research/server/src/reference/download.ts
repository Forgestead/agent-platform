import { type DownloadDeps, DownloadError, downloadPublic } from '@forgestead/agent-core/http/public-download.ts';

import { isPdfHeader, MAX_PDF_BYTES, sanitizePdfName } from './pdf-file.ts';

export { type DownloadDeps, DownloadError };

/** 후보 PDF 내려받기의 상한(설계 5.4). */
export const DOWNLOAD_TIMEOUT_MS = 60_000;

export interface Downloaded {
  readonly bytes: Uint8Array;
  /** 정리한 파일 이름(`….pdf`). */
  readonly fileName: string;
  readonly finalUrl: string;
}

/** PDF 주소를 받아 온다. 주소와 리다이렉트의 검사는 core 가 하고(설계 5.4), 여기서는 내용이 `%PDF` 로 시작하는지 본다. 상한은 60초, 100MB. */
export async function downloadPdf(url: string, deps: DownloadDeps = {}): Promise<Downloaded> {
  const file = await downloadPublic(url, {
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    maxBytes: MAX_PDF_BYTES,
    ...deps,
    accept: 'application/pdf,*/*;q=0.8',
  });
  if (!isPdfHeader(file.bytes)) {
    throw new DownloadError('받은 내용이 PDF가 아닙니다(%PDF로 시작하지 않음).');
  }
  return { bytes: file.bytes, fileName: fileNameOf(file.headers, file.url), finalUrl: file.url.href };
}

/** 파일 이름: Content-Disposition 의 filename, 없으면 주소의 마지막 경로 조각. */
function fileNameOf(headers: Headers, url: URL): string {
  const disposition = headers.get('content-disposition') ?? '';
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
