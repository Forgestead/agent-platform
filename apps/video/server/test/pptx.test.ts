import { describe, expect, test } from 'bun:test';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { strToU8, zipSync } from 'fflate';

import { ENTRY_MAX_BYTES, extractPptx, pptxMarkdown } from '../src/upload/pptx.ts';
import { buildPptx, tinyPdf } from './support/fixtures.ts';

describe('PPTX 글 뽑기', () => {
  test('슬라이드마다 문단 글을 뽑는다(문단 안의 조각은 한 줄로)', () => {
    const pptx = buildPptx([
      { paragraphs: [['영상 ', '기획서'], ['대상: 개발자']] },
      { paragraphs: [['두 번째']] },
    ]);
    expect(extractPptx(pptx).slides).toEqual([
      { no: 1, texts: ['영상 기획서', '대상: 개발자'], notes: [] },
      { no: 2, texts: ['두 번째'], notes: [] },
    ]);
  });

  test('슬라이드 순서는 파일 이름의 숫자 순이다(slide10 이 slide2 뒤)', () => {
    const pptx = buildPptx(
      [{ paragraphs: [['열']] }, { paragraphs: [['하나']] }, { paragraphs: [['둘']] }],
      { numbers: [10, 1, 2] },
    );
    const slides = extractPptx(pptx).slides;
    expect(slides.map((s) => s.no)).toEqual([1, 2, 10]);
    expect(slides.map((s) => s.texts[0])).toEqual(['하나', '둘', '열']);
  });

  test('발표자 노트는 슬라이드 rels 로 짝짓고 본문 자리 글만 뽑는다(쪽 번호 빼기)', () => {
    const pptx = buildPptx(
      [
        { paragraphs: [['첫 장']], notes: ['여기서 인사', '30초 안에'] },
        { paragraphs: [['둘째 장']], notes: ['데모를 보여 준다'] },
      ],
      // 노트 파일 번호가 슬라이드 번호와 다르다 — 번호가 아니라 rels 로 짝지어야 한다
      { noteNumbers: [2, 1] },
    );
    const slides = extractPptx(pptx).slides;
    expect(slides[0]!.notes).toEqual(['여기서 인사', '30초 안에']);
    expect(slides[1]!.notes).toEqual(['데모를 보여 준다']);
  });

  test('XML 문자 참조를 푼다', () => {
    const pptx = buildPptx([{ paragraphs: [['A & B <C> "D"']] }]);
    expect(extractPptx(pptx).slides[0]!.texts).toEqual(['A & B <C> "D"']);
    const raw = zipSync({
      'ppt/slides/slide1.xml': strToU8('<p:sld><a:p><a:r><a:t>&#54620;&#xAE00; &apos;x&apos;</a:t></a:r></a:p></p:sld>'),
    });
    expect(extractPptx(raw).slides[0]!.texts).toEqual(["한글 'x'"]);
  });

  test('글 없는 슬라이드도 번호를 남긴다', () => {
    const raw = zipSync({ 'ppt/slides/slide1.xml': strToU8('<p:sld><p:cSld/></p:sld>') });
    expect(extractPptx(raw).slides).toEqual([{ no: 1, texts: [], notes: [] }]);
  });

  test('깨진 zip 은 거부한다', () => {
    const broken = buildPptx([{ paragraphs: [['a']] }]).slice(0, 60);
    expect(() => extractPptx(broken)).toThrow(InputError);
    expect(() => extractPptx(tinyPdf())).toThrow('PPTX 파일을 열 수 없습니다');
  });

  test('슬라이드가 없는 zip 은 거부한다', () => {
    const noSlides = zipSync({ 'word/document.xml': strToU8('<w:document/>') });
    expect(() => extractPptx(noSlides)).toThrow('슬라이드가 없습니다');
  });

  test('너무 큰 슬라이드 항목은 거부한다(압축 폭탄)', () => {
    const huge = zipSync({ 'ppt/slides/slide1.xml': new Uint8Array(ENTRY_MAX_BYTES + 1) });
    expect(() => extractPptx(huge)).toThrow('너무 큽니다');
  });
});

describe('PPTX 마크다운', () => {
  test('## 슬라이드 N 마다 글 목록과 발표자 노트', () => {
    const md = pptxMarkdown('발표.pptx', {
      slides: [
        { no: 1, texts: ['제목', '부제'], notes: ['인사'] },
        { no: 2, texts: [], notes: [] },
      ],
    });
    expect(md).toBe(
      [
        '# 발표.pptx 의 슬라이드 글',
        '',
        '슬라이드 2장. 서버가 올릴 때 뽑은 글이다(슬라이드 글과 발표자 노트).',
        '',
        '## 슬라이드 1',
        '',
        '- 제목',
        '- 부제',
        '',
        '발표자 노트:',
        '',
        '> 인사',
        '',
        '## 슬라이드 2',
        '',
        '(글 없음)',
        '',
      ].join('\n'),
    );
  });
});
