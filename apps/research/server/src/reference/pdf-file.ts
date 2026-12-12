import { extname, join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { ensureDirInside, existsNoFollow, writeInside } from '../project/safe-write.ts';

/** 참고 문헌 PDF 를 두는 폴더(프로젝트 폴더 기준). */
export const REFERENCES_DIR = 'references';
/** PDF 하나의 최대 크기(설계 5.4). */
export const MAX_PDF_BYTES = 100 * 1024 * 1024;
const MAGIC = [0x25, 0x50, 0x44, 0x46]; // %PDF
const STEM_MAX = 120;
const KEY_MAX = 40;

/** 파일 이름이 `.pdf` 로 끝나는가(대소문자 무관). */
export function hasPdfExtension(name: string): boolean {
  return extname(name).toLowerCase() === '.pdf';
}

/** 내용이 `%PDF` 로 시작하는가. */
export function isPdfHeader(bytes: Uint8Array): boolean {
  return bytes.length >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);
}

/** 올린 PDF 검사: 확장자, 크기, 머리. 어긋나면 이유를 담은 `InputError`. */
export function checkPdf(name: string, bytes: Uint8Array, maxBytes = MAX_PDF_BYTES): void {
  if (!hasPdfExtension(name)) {
    throw new InputError(`PDF 파일(.pdf)만 넣을 수 있습니다: ${name}`);
  }
  if (bytes.length === 0) {
    throw new InputError(`빈 파일입니다: ${name}`);
  }
  if (bytes.length > maxBytes) {
    throw new InputError(`파일이 너무 큽니다(최대 ${Math.round(maxBytes / 1024 / 1024)}MB): ${name}`);
  }
  if (!isPdfHeader(bytes)) {
    throw new InputError(`PDF 내용이 아닙니다(%PDF 로 시작하지 않음): ${name}`);
  }
}

/**
 * 파일 이름 정리: 경로 부분과 경로 문자(`/ \ : * ? " < > |`), 제어 문자를 지우고, 앞뒤 점과 공백을 떼고, 확장자를 `.pdf` 로 맞춘다.
 * 남는 것이 없으면 `paper.pdf`. 한글 같은 글자는 그대로 둔다.
 */
export function sanitizePdfName(name: string): string {
  const last = (name.split(/[/\\]/).pop() ?? '').trim();
  const stem = hasPdfExtension(last) ? last.slice(0, -4) : last;
  const clean = stem
    .replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, STEM_MAX)
    .trim();
  return `${clean === '' ? 'paper' : clean}.pdf`;
}

/** 폴더 안에서 겹치지 않는 이름: `a.pdf` 가 있으면 `a-2.pdf`, `a-3.pdf` … */
export function uniqueName(dir: string, name: string): string {
  if (!existsNoFollow(join(dir, name))) {
    return name;
  }
  const ext = extname(name);
  const stem = name.slice(0, -ext.length);
  for (let n = 2; ; n++) {
    const next = `${stem}-${n}${ext}`;
    if (!existsNoFollow(join(dir, next))) {
      return next;
    }
  }
}

/**
 * PDF 를 `references/` 에 정리한 이름으로 쓴다. 돌려주는 것은 프로젝트 폴더 기준 경로.
 *
 * @throws InputError `references/` 가 링크일 때(밖에 쓰지 않는다)
 */
export function savePdf(root: string, name: string, bytes: Uint8Array): string {
  const dir = ensureDirInside(root, REFERENCES_DIR);
  const file = uniqueName(dir, sanitizePdfName(name));
  writeInside(root, `${REFERENCES_DIR}/${file}`, bytes, { exclusive: true });
  return `${REFERENCES_DIR}/${file}`;
}

/**
 * 참고 문헌 키(노트 파일 이름, bib 인용 키): 영문 소문자, 숫자, 하이픈. 이미 쓰는 키면 `-2`, `-3` …
 * 영문이 하나도 없으면 `ref`.
 */
export function referenceKey(source: string, taken: ReadonlySet<string>): string {
  const base =
    source
      .toLowerCase()
      .replace(/\.pdf$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, KEY_MAX)
      .replace(/-+$/, '') || 'ref';
  if (!taken.has(base)) {
    return base;
  }
  for (let n = 2; ; n++) {
    const next = `${base}-${n}`;
    if (!taken.has(next)) {
      return next;
    }
  }
}
