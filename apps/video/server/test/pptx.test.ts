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

  test('슬라이드 순서는 presentation.xml 의 발표 순서다(옮긴 슬라이드는 파일 번호와 다르다)', () => {
    // slide3 을 맨 앞으로 옮긴 파일: 파일 이름은 그대로, sldIdLst 만 3, 1, 2
    const pptx = buildPptx([{ paragraphs: [['하나']] }, { paragraphs: [['둘']] }, { paragraphs: [['셋']] }], { order: [3, 1, 2] });
    const slides = extractPptx(pptx).slides;
    expect(slides.map((s) => s.no)).toEqual([3, 1, 2]);
    expect(slides.map((s) => s.texts[0])).toEqual(['셋', '하나', '둘']);
    expect(pptxMarkdown('d.pptx', extractPptx(pptx))).toContain('## 슬라이드 1\n\n- 셋');
  });

  test('발표 목록에 없는 슬라이드는 숫자 순으로 뒤에 붙인다(글을 잃지 않는다)', () => {
    const pptx = buildPptx(
      [{ paragraphs: [['하나']] }, { paragraphs: [['둘']] }, { paragraphs: [['셋']] }, { paragraphs: [['열']] }],
      { numbers: [1, 2, 3, 10], order: [2, 1, 99] },
    );
    expect(extractPptx(pptx).slides.map((s) => s.no)).toEqual([2, 1, 3, 10]);
  });

  test('발표 목록이 있어도 rels 가 없으면 숫자 순이다', () => {
    const pptx = buildPptx([{ paragraphs: [['하나']] }, { paragraphs: [['둘']] }], {
      order: [2, 1],
      extra: { 'ppt/_rels/presentation.xml.rels': strToU8('<Relationships/>') },
    });
    expect(extractPptx(pptx).slides.map((s) => s.no)).toEqual([1, 2]);
  });

  test('발표 목록이 없으면 파일 이름의 숫자 순이다(slide10 이 slide2 뒤)', () => {
    const pptx = buildPptx(
      [{ paragraphs: [['열']] }, { paragraphs: [['하나']] }, { paragraphs: [['둘']] }],
      { numbers: [10, 1, 2] },
    );
    const slides = extractPptx(pptx).slides;
    expect(slides.map((s) => s.no)).toEqual([1, 2, 10]);
    expect(slides.map((s) => s.texts[0])).toEqual(['하나', '둘', '열']);
    // 마크다운의 슬라이드 번호는 차례 번호(1..장 수)다 — Claude 가 인용하는 번호가 장 수 검사와 맞게
    const md = pptxMarkdown('d.pptx', extractPptx(pptx));
    expect(md).toContain('## 슬라이드 3\n\n- 열');
    expect(md).not.toContain('슬라이드 10');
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

  test('문단 꼴: 속성 있는 문단, 닫는 태그 없는 빈 문단(<a:p/>), 비슷한 이름의 태그(<a:pPr>)', () => {
    const xml =
      '<p:sld><a:p><a:pPr algn="ctr"/><a:r><a:t>가운데</a:t></a:r></a:p><a:p/>' +
      '<a:p lvl="1"><a:r><a:t xml:space="preserve">둘째 </a:t></a:r><a:r><a:t>줄</a:t></a:r></a:p></p:sld>';
    const zip = zipSync({ 'ppt/slides/slide1.xml': strToU8(xml) });
    expect(extractPptx(zip).slides[0]!.texts).toEqual(['가운데', '둘째 줄']);
  });

  // 올리기 요청 안에서 동기로 돈다 — 한 번 훑는 선형 스캔이어야 한다(옛 정규식은 닫히지 않은 <a:p> 1MB 에 1분 넘게 걸렸다)
  const MB = 1024 * 1024;
  const timed = (files: Record<string, string>) => {
    const zip = zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
    const start = performance.now();
    extractPptx(zip);
    return performance.now() - start;
  };

  test('닫히지 않은 <a:p> 1MB 도 1초 안에 끝난다', () => {
    expect(timed({ 'ppt/slides/slide1.xml': '<a:p>'.repeat(MB / 5) })).toBeLessThan(1000);
    expect(timed({ 'ppt/slides/slide1.xml': '<a:p><a:t>'.repeat(MB / 10) + '</a:p>' })).toBeLessThan(1000);
  }, 5000);

  test('노트와 rels 의 닫히지 않은 태그 1MB 도 1초 안에 끝난다', () => {
    const slide = '<a:p><a:r><a:t>본문</a:t></a:r></a:p>';
    expect(
      timed({
        'ppt/slides/slide1.xml': slide,
        'ppt/slides/_rels/slide1.xml.rels': '<Relationship Type="x'.repeat(MB / 22),
        'ppt/notesSlides/notesSlide1.xml': '<p:sp><p:ph type="b'.repeat(MB / 20),
      }),
    ).toBeLessThan(1000);
    expect(timed({ 'ppt/slides/slide1.xml': slide, 'ppt/notesSlides/notesSlide1.xml': '<a:fld id="1">'.repeat(MB / 14) })).toBeLessThan(1000);
  }, 5000);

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
