import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { MaterialType } from '../api/stage-data.ts';

/**
 * 올리기 검사(설계 6.4). 확장자와 머리 바이트가 같은 형식인지, 크기가 상한 안인지 본다. 거부는 `InputError`(화면에 그대로 보이는 글).
 */

/**
 * HTTP 요청 본문 상한: Bun 기본값 128MB. core `listen` 에 본문 상한 옵션이 없어, 이보다 큰 본문은 처리기에 오기 전에
 * Bun 이 413 으로 끊는다(실측, `test/upload-limit.test.ts`). core 가 옵션을 내면 설계값(자료 200MB)에 맞춰 올린다.
 */
export const REQUEST_BODY_MAX_BYTES = 128 * 1024 * 1024;
/** 파일 하나를 올린 multipart 요청에서 파일 말고 붙는 몫(경계, 머리, 파일 이름). 실측은 1KB 안팎, 넉넉히 둔다. */
export const MULTIPART_MARGIN_BYTES = 1024 * 1024;
/**
 * 자료 파일 하나의 최대 크기(127MB). 검사, HTTP 상한, 화면 안내가 모두 이 상수에서 나온다. 파일 하나를 올린 요청이
 * 본문 상한 안에 드는 값이다 — 128MB 꼭 맞는 파일은 multipart 머리 때문에 본문이 상한을 넘어 받을 수 없다(실측).
 * 설계(6.4)는 200MB 다.
 */
export const MATERIAL_MAX_BYTES = REQUEST_BODY_MAX_BYTES - MULTIPART_MARGIN_BYTES;
export const BRIEF_MAX_BYTES = 1024 * 1024;

export const MATERIAL_EXTENSIONS = ['.pdf', '.pptx', '.png', '.jpg', '.jpeg', '.webp'] as const;
export const BRIEF_EXTENSIONS = ['.txt', '.md'] as const;

export const OLD_PPT_MESSAGE =
  '옛 PowerPoint 형식(.ppt)은 받지 않습니다. PowerPoint 에서 「파일 > 다른 이름으로 저장 > PowerPoint 프레젠테이션(.pptx)」으로 저장한 뒤 올려 주세요.';

const MATERIAL_FORMATS = 'PDF, PPTX, PNG, JPG, WEBP';

/** 빈 파일. 이름이 없는 파일 조각(Bun 은 빈 파일 조각의 이름을 버린다)도 이 이유로 거부한다. */
export const EMPTY_FILE = '빈 파일입니다.';

export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

export interface MaterialCheck {
  readonly type: MaterialType;
  readonly mime: string;
}

/** 확장자(점 포함, 소문자). 없으면 빈 글. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

/** 크기 상한. 본문을 다 읽기 전(Content-Length)에도 쓴다. */
export function checkSize(size: number, max: number): void {
  if (size > max) {
    throw new InputError(`파일이 너무 큽니다(${megabytes(size)}). 최대 ${megabytes(max)} 까지 받습니다.`);
  }
}

/*
 * 검사 함수의 오류 글(거부 이유)에는 파일 이름을 넣지 않는다. 이름은 보이는 곳에서 `rejectionText`(src/api/upload-text.ts)가
 * 한 번만 붙인다.
 */

/** 자료(PDF·PPTX·이미지)를 검사해 종류와 MIME 을 돌려준다. */
export function checkMaterial(name: string, bytes: Uint8Array): MaterialCheck {
  const ext = extensionOf(name);
  if (ext === '.ppt' || isOleDocument(bytes)) {
    throw new InputError(OLD_PPT_MESSAGE);
  }
  if ((BRIEF_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new InputError('설명(.txt, .md)은 「설명」 칸에 올려 주세요.');
  }
  if (!(MATERIAL_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new InputError(`받지 않는 형식입니다. 자료는 ${MATERIAL_FORMATS} 를 받습니다.`);
  }
  if (bytes.length === 0) {
    throw new InputError(EMPTY_FILE);
  }
  checkSize(bytes.length, MATERIAL_MAX_BYTES);
  switch (ext) {
    case '.pdf':
      expectHead(isPdf(bytes), 'PDF');
      return { type: 'pdf', mime: 'application/pdf' };
    case '.pptx':
      expectHead(isZip(bytes), 'PPTX');
      if (!containsAscii(bytes, 'ppt/slides/')) {
        throw new InputError('PowerPoint 슬라이드(ppt/slides/)가 없는 파일입니다. PowerPoint 로 저장한 .pptx 를 올려 주세요.');
      }
      return { type: 'pptx', mime: PPTX_MIME };
    case '.png':
      expectHead(startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'PNG');
      return { type: 'image', mime: 'image/png' };
    case '.webp':
      expectHead(ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP', 'WEBP');
      return { type: 'image', mime: 'image/webp' };
    default:
      expectHead(startsWith(bytes, [0xff, 0xd8, 0xff]), 'JPG');
      return { type: 'image', mime: 'image/jpeg' };
  }
}

/** 설명(.txt·.md)을 검사해 UTF-8 글을 돌려준다(BOM 은 뗀다). */
export function checkBrief(name: string, bytes: Uint8Array): string {
  const ext = extensionOf(name);
  if ((MATERIAL_EXTENSIONS as readonly string[]).includes(ext) || ext === '.ppt') {
    throw new InputError(`자료(${MATERIAL_FORMATS})는 「자료」 칸에 올려 주세요.`);
  }
  if (!(BRIEF_EXTENSIONS as readonly string[]).includes(ext)) {
    throw new InputError('설명은 .txt, .md 파일만 받습니다.');
  }
  checkSize(bytes.length, BRIEF_MAX_BYTES);
  return checkBriefText(decodeUtf8(bytes));
}

/** 화면 편집기에서 쓴 설명 글. 비었거나 1MB 를 넘으면 거부한다. */
export function checkBriefText(text: string): string {
  const clean = text.startsWith('﻿') ? text.slice(1) : text;
  if (clean.trim() === '') {
    throw new InputError('설명이 비어 있습니다.');
  }
  checkSize(new TextEncoder().encode(clean).length, BRIEF_MAX_BYTES);
  if (clean.includes('\u0000')) {
    throw new InputError('글 파일이 아닙니다(이진 자료가 섞여 있습니다).');
  }
  return clean;
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new InputError('UTF-8 글이 아닙니다. 메모장 등에서 「UTF-8」로 다시 저장해 올려 주세요.');
  }
}

function expectHead(ok: boolean, format: string): void {
  if (!ok) {
    throw new InputError(`파일 내용이 ${format} 가 아닙니다(확장자와 내용이 다릅니다).`);
  }
}

function isPdf(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, 5) === '%PDF-';
}

function isZip(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
}

/** 옛 Office 형식(OLE 복합 문서): .ppt·.doc·.xls. */
function isOleDocument(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
}

function startsWith(bytes: Uint8Array, head: readonly number[]): boolean {
  return bytes.length >= head.length && head.every((b, i) => bytes[i] === b);
}

function ascii(bytes: Uint8Array, from: number, to: number): string {
  return String.fromCharCode(...bytes.subarray(from, to));
}

/** zip 의 항목 이름은 압축되지 않고 남는다 — 이름 조각을 바이트로 찾는다. */
function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = [...text].map((c) => c.charCodeAt(0));
  const first = needle[0];
  outer: for (let i = bytes.indexOf(first ?? 0); i >= 0 && i <= bytes.length - needle.length; i = bytes.indexOf(first ?? 0, i + 1)) {
    for (let j = 1; j < needle.length; j++) {
      if (bytes[i + j] !== needle[j]) {
        continue outer;
      }
    }
    return true;
  }
  return false;
}

/** 크기 표기(`127MB`, `1.5MB`, `300KB`). 화면의 `bytes()` 와 같은 꼴. */
export function megabytes(size: number): string {
  const mb = size / (1024 * 1024);
  return mb >= 1 ? `${Number.isInteger(mb) ? mb : mb.toFixed(1)}MB` : `${Math.ceil(size / 1024)}KB`;
}
