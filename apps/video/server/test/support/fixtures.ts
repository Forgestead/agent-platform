import { strToU8, zipSync, type Zippable } from 'fflate';

/**
 * 시험·smoke 용 작은 파일들. 모두 코드로 만든다(저장소에 바이너리를 두지 않는다).
 */

/**
 * 쪽 수 어림이 적게 세는 PDF(3쪽): 1쪽은 맨 객체, 나머지 2쪽은 압축된 객체 스트림(/ObjStm) 안에 있다는 꼴만 흉내 낸다.
 * 바이트 검사(%PDF-)는 통과하고 `pdfPageCount` 는 1 을 센다.
 */
export function undercountedPdf(): Uint8Array {
  return utf8(
    [
      '%PDF-1.7',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [3 0 R 10 0 R 11 0 R] /Count 3 >> endobj',
      '3 0 obj << /Type /Page /Parent 2 0 R >> endobj',
      '4 0 obj << /Type /ObjStm /N 2 /First 10 /Filter /FlateDecode /Length 8 >> stream',
      'xx\u0001\u0002compressed',
      'endstream endobj',
      '%%EOF',
    ].join('\n'),
  );
}

/** 한 쪽짜리 PDF(쪽마다 글 한 줄). xref 위치를 계산해 실제로 열리는 파일을 만든다. ASCII 글만 넣는다. */
export function tinyPdf(pages: readonly string[] = ['Hello video agent']): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 3 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  const fontId = 3 + pages.length * 2;
  pages.forEach((line, i) => {
    const pageId = pageIds[i]!;
    const stream = `BT /F1 18 Tf 72 720 Td (${line.replace(/[()\\]/g, '')}) Tj ET`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  objects[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = out.length;
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id++) {
    out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

export interface SlideSpec {
  /** 슬라이드의 문단(문단마다 글 조각들 — 조각은 한 줄로 이어진다). */
  readonly paragraphs: readonly (readonly string[])[];
  /** 발표자 노트 문단(없으면 노트 없음). */
  readonly notes?: readonly string[];
}

export interface PptxOptions {
  /** 슬라이드 파일 번호(기본 1, 2, 3 …). 순서 시험에서 `slide10` 같은 번호를 준다. */
  readonly numbers?: readonly number[];
  /** 노트 파일 번호(기본은 슬라이드 번호와 같다). rels 로 짝짓는지 시험할 때 다르게 준다. */
  readonly noteNumbers?: readonly number[];
  /**
   * 발표 순서(슬라이드 파일 번호). 주면 `presentation.xml` 의 `<p:sldIdLst>` 와 presentation rels 를 쓴다.
   * PowerPoint 에서 슬라이드를 옮긴 파일처럼 파일 번호와 다른 순서를 줄 수 있다. 없으면 목록 없이 둔다.
   */
  readonly order?: readonly number[];
  /** 더할 항목(깨진 구조 시험). */
  readonly extra?: Zippable;
}

const A_NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const P_NS = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const R_NS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function paragraph(runs: readonly string[]): string {
  return `<a:p>${runs.map((r) => `<a:r><a:rPr lang="ko-KR"/><a:t>${escapeXml(r)}</a:t></a:r>`).join('')}</a:p>`;
}

function shape(id: number, placeholder: string, body: string): string {
  return (
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr/><p:nvPr><p:ph type="${placeholder}"/></p:nvPr></p:nvSpPr>` +
    `<p:spPr/><p:txBody><a:bodyPr/>${body}</p:txBody></p:sp>`
  );
}

/** 최소 구조의 PPTX(zip). PowerPoint 가 만드는 것처럼 슬라이드 rels 로 노트를 잇고, 노트에는 쪽 번호 자리도 둔다. */
export function buildPptx(slides: readonly SlideSpec[], options: PptxOptions = {}): Uint8Array {
  const numbers = options.numbers ?? slides.map((_, i) => i + 1);
  const noteNumbers = options.noteNumbers ?? numbers;
  const files: Zippable = {
    '[Content_Types].xml': strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    ),
    'ppt/presentation.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?><p:presentation ${P_NS} ${R_NS}/>`),
  };
  if (options.order !== undefined) {
    // rId 는 파일 번호와 일부러 다르게 매긴다(PowerPoint 도 옮긴 뒤 둘이 어긋난다)
    const ids = options.order.map((n, i) => `<p:sldId id="${256 + i}" r:id="rId${100 + n}"/>`).join('');
    files['ppt/presentation.xml'] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><p:presentation ${P_NS} ${R_NS}>` +
        '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
        `<p:sldIdLst>${ids}</p:sldIdLst></p:presentation>`,
    );
    const rels = options.order
      .map(
        (n) =>
          `<Relationship Id="rId${100 + n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${n}.xml"/>`,
      )
      .join('');
    files['ppt/_rels/presentation.xml.rels'] = strToU8(
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>' +
        `${rels}</Relationships>`,
    );
  }
  slides.forEach((slide, i) => {
    const n = numbers[i]!;
    const body = slide.paragraphs.map(paragraph).join('');
    files[`ppt/slides/slide${n}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><p:sld ${A_NS} ${P_NS} ${R_NS}><p:cSld><p:spTree>${shape(2, 'title', body)}</p:spTree></p:cSld></p:sld>`,
    );
    if (slide.notes !== undefined) {
      const m = noteNumbers[i]!;
      files[`ppt/slides/_rels/slide${n}.xml.rels`] = strToU8(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${m}.xml"/>` +
          '</Relationships>',
      );
      const notesBody = slide.notes.map((line) => paragraph([line])).join('');
      const slideNumber = `<a:p><a:fld id="{1}" type="slidenum"><a:t>${n}</a:t></a:fld></a:p>`;
      files[`ppt/notesSlides/notesSlide${m}.xml`] = strToU8(
        `<?xml version="1.0" encoding="UTF-8"?><p:notes ${A_NS} ${P_NS} ${R_NS}><p:cSld><p:spTree>` +
          shape(2, 'sldImg', '') +
          shape(3, 'body', notesBody) +
          shape(4, 'sldNum', slideNumber) +
          '</p:spTree></p:cSld></p:notes>',
      );
    }
  });
  return zipSync({ ...files, ...(options.extra ?? {}) });
}

/** PNG 머리(8바이트) + 조금. 실제 그림은 아니지만 머리 검사를 통과한다. */
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
export const JPG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0]);
export const WEBP_BYTES = new TextEncoder().encode('RIFF\u0010\u0000\u0000\u0000WEBPVP8 ');

/** 옛 PowerPoint(.ppt, OLE 복합 문서) 머리. */
export const OLD_PPT_BYTES = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

/** 시험용 기획 기록(구성 둘: intro, body). 자료 id 는 넘겨준 것을 쓴다. */
export function samplePlan(assetId: number | null = null, title = '영상 기획'): import('../../src/api/stage-data.ts').PlanData {
  return {
    title,
    audience: '개발자',
    goal: '써 보게 한다',
    durationSec: 60,
    tone: '친근',
    keyMessages: ['빠르다', '쉽다'],
    sections: [
      { id: 'intro', name: '도입', seconds: 15, summary: '인사', materials: assetId === null ? [] : [{ assetId, page: 1 }] },
      { id: 'body', name: '본론', seconds: 45, summary: '설명', materials: [] },
    ],
  };
}
