import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { describe, expect, test } from 'bun:test';

import {
  BRIEF_MAX_BYTES,
  checkBrief,
  checkMaterial,
  checkSize,
  MATERIAL_MAX_BYTES,
  MULTIPART_MARGIN_BYTES,
  OLD_PPT_MESSAGE,
  PPTX_MIME,
  REQUEST_BODY_MAX_BYTES,
} from '../src/upload/check.ts';
import { pdfPageCount } from '../src/upload/pdf-pages.ts';
import { buildPptx, JPG_BYTES, OLD_PPT_BYTES, PNG_BYTES, tinyPdf, undercountedPdf, utf8, WEBP_BYTES } from './support/fixtures.ts';

function rejection(work: () => unknown): string {
  try {
    work();
  } catch (e) {
    expect(e).toBeInstanceOf(InputError);
    return (e as Error).message;
  }
  throw new Error('거부하지 않았다');
}

describe('자료 올리기 검사', () => {
  test('PDF·PPTX·PNG·JPG·WEBP 를 받는다', () => {
    expect(checkMaterial('기획서.pdf', tinyPdf())).toEqual({ type: 'pdf', mime: 'application/pdf' });
    expect(checkMaterial('deck.PPTX', buildPptx([{ paragraphs: [['제목']] }]))).toEqual({
      type: 'pptx',
      mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
    expect(checkMaterial('a.png', PNG_BYTES)).toEqual({ type: 'image', mime: 'image/png' });
    expect(checkMaterial('a.jpg', JPG_BYTES)).toEqual({ type: 'image', mime: 'image/jpeg' });
    expect(checkMaterial('a.jpeg', JPG_BYTES)).toEqual({ type: 'image', mime: 'image/jpeg' });
    expect(checkMaterial('a.webp', WEBP_BYTES)).toEqual({ type: 'image', mime: 'image/webp' });
  });

  test('확장자와 머리 바이트가 다르면 거부한다', () => {
    expect(rejection(() => checkMaterial('가짜.pdf', PNG_BYTES))).toContain('PDF');
    expect(rejection(() => checkMaterial('가짜.png', tinyPdf()))).toContain('PNG');
    expect(rejection(() => checkMaterial('가짜.jpg', PNG_BYTES))).toContain('JPG');
    expect(rejection(() => checkMaterial('가짜.webp', PNG_BYTES))).toContain('WEBP');
    expect(rejection(() => checkMaterial('가짜.pptx', tinyPdf()))).toContain('PPTX');
  });

  test('zip 이어도 PowerPoint 슬라이드가 없으면 PPTX 로 받지 않는다', () => {
    const notPptx = buildPptx([]);
    expect(rejection(() => checkMaterial('문서.pptx', notPptx))).toContain('슬라이드');
  });

  test('옛 .ppt 는 PPTX 로 저장해 올려 달라고 안내한다', () => {
    const message = rejection(() => checkMaterial('옛발표.ppt', OLD_PPT_BYTES));
    expect(message).toBe(OLD_PPT_MESSAGE);
    expect(message).toContain('.pptx');
    // 확장자를 바꿔 올려도 머리로 알아본다
    expect(rejection(() => checkMaterial('옛발표.pptx', OLD_PPT_BYTES))).toBe(OLD_PPT_MESSAGE);
  });

  test('설명 파일과 받지 않는 형식은 이유와 받는 형식을 알린다', () => {
    expect(rejection(() => checkMaterial('메모.md', utf8('# 메모')))).toContain('설명');
    const message = rejection(() => checkMaterial('보고서.docx', utf8('PK')));
    expect(message).toContain('PDF');
    expect(message).toContain('PPTX');
  });

  test('빈 파일과 자료 최대 크기(200MB)를 넘는 파일은 거부한다', () => {
    expect(rejection(() => checkMaterial('빈.pdf', new Uint8Array()))).toContain('빈 파일');
    expect(MATERIAL_MAX_BYTES).toBe(200 * 1024 * 1024);
    expect(rejection(() => checkSize(MATERIAL_MAX_BYTES + 1, MATERIAL_MAX_BYTES))).toContain('200MB');
    expect(() => checkSize(MATERIAL_MAX_BYTES, MATERIAL_MAX_BYTES)).not.toThrow();
  });

  test('요청 본문 상한은 자료 최대 크기에 multipart 머리 몫을 더한 값이다(Bun 기본 128MB 보다 크다)', async () => {
    expect(REQUEST_BODY_MAX_BYTES).toBe(201 * 1024 * 1024);
    expect(REQUEST_BODY_MAX_BYTES).toBeGreaterThan(128 * 1024 * 1024);
    expect(MATERIAL_MAX_BYTES + MULTIPART_MARGIN_BYTES).toBe(REQUEST_BODY_MAX_BYTES);
    // 파일 하나를 올린 요청에서 파일 말고 붙는 바이트(경계, 머리, 긴 한글 이름)가 그 몫 안이다
    const size = 1000;
    const form = new FormData();
    form.append('file', new File([new Uint8Array(size)], `${'가'.repeat(255)}.pptx`, { type: PPTX_MIME }));
    const body = await new Response(form).arrayBuffer();
    expect(body.byteLength - size).toBeGreaterThan(0);
    expect(body.byteLength - size).toBeLessThan(MULTIPART_MARGIN_BYTES);
  });
});

describe('설명 올리기 검사', () => {
  test('.txt·.md 의 UTF-8 텍스트을 돌려준다(BOM 은 뗀다)', () => {
    expect(checkBrief('설명.md', utf8('# 영상 설명\n대상: 개발자'))).toBe('# 영상 설명\n대상: 개발자');
    expect(checkBrief('설명.TXT', utf8('﻿메모'))).toBe('메모');
  });

  test('UTF-8 이 아니면 거부한다', () => {
    const eucKr = new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb]); // 「한글」 EUC-KR
    expect(rejection(() => checkBrief('설명.txt', eucKr))).toContain('UTF-8');
  });

  test('글 파일이 아니면 거부한다', () => {
    expect(rejection(() => checkBrief('설명.md', new Uint8Array([0x61, 0, 0x62])))).toContain('글 파일');
  });

  test('자료 형식과 받지 않는 형식은 이유를 알린다', () => {
    expect(rejection(() => checkBrief('자료.pdf', tinyPdf()))).toContain('자료');
    expect(rejection(() => checkBrief('설명.rtf', utf8('{\\rtf1}')))).toContain('.txt');
  });

  test('1MB 를 넘으면 거부한다', () => {
    expect(BRIEF_MAX_BYTES).toBe(1024 * 1024);
    const big = new Uint8Array(BRIEF_MAX_BYTES + 1).fill(0x61);
    expect(rejection(() => checkBrief('큰.md', big))).toContain('1MB');
  });

  test('빈 설명은 거부한다', () => {
    expect(rejection(() => checkBrief('빈.md', utf8('  \n ')))).toContain('비어');
  });
});

describe('PDF 쪽 수', () => {
  test('쪽 객체를 센다', () => {
    expect(pdfPageCount(tinyPdf(['one', 'two', 'three']))).toBe(3);
    expect(pdfPageCount(tinyPdf())).toBe(1);
  });

  test('셀 수 없으면 null', () => {
    expect(pdfPageCount(utf8('%PDF-1.7 compressed'))).toBeNull();
  });

  test('어림일 뿐이다: 쪽 객체 일부가 객체 스트림에 압축돼 있으면 적게 센다', () => {
    // 3쪽 문서에서 1쪽만 맨 객체이고 2쪽은 압축된 객체 스트림 안에 있다(PDF 1.5+ 에서 흔하다)
    expect(pdfPageCount(undercountedPdf())).toBe(1);
  });
});
