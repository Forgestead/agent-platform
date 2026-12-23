import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { strFromU8, unzipSync } from 'fflate';

/**
 * PPTX 글 뽑기(설계 6.4). Claude Code 는 PPTX 를 직접 읽지 못하므로 올릴 때 슬라이드 글과 발표자 노트를 뽑아
 * `<파일>.pptx.md` 로 함께 둔다.
 *
 * - zip 은 `fflate` 의 `unzipSync` 로 푼다. 필요한 항목(슬라이드, 슬라이드 rels, 노트)만 푼다.
 * - 슬라이드 순서는 발표 순서다: `ppt/presentation.xml` 의 `<p:sldIdLst>` 차례를 `ppt/_rels/presentation.xml.rels` 로
 *   파일에 잇는다. PowerPoint 에서 슬라이드를 옮기면 파일 이름은 그대로이고 이 목록만 바뀐다. 목록이 없거나 하나도 잇지
 *   못하면 파일 이름의 숫자 순(`slide10` 이 `slide2` 뒤)이고, 목록에 없는 슬라이드는 숫자 순으로 뒤에 붙인다(글을 잃지
 *   않게). 마크다운의 슬라이드 번호는 그 차례(1부터)다.
 * - 발표자 노트는 슬라이드 rels 의 notesSlide 관계로 짝짓는다(없으면 같은 번호). 노트의 본문 자리 글만 뽑는다
 *   (그림 자리와 쪽 번호 자리는 뺀다).
 * - 깨진 zip, 슬라이드 없는 zip, 너무 큰 항목은 거부한다(`InputError`).
 */

/** 항목 하나의 풀린 크기 상한. 슬라이드 XML 은 커야 수백 KB 다 — 압축 폭탄을 막는다. */
export const ENTRY_MAX_BYTES = 20 * 1024 * 1024;
/** 푸는 항목 전체의 상한. */
export const TOTAL_MAX_BYTES = 200 * 1024 * 1024;

export interface PptxSlide {
  /** 슬라이드 파일 번호(`slide<N>.xml` 의 N). */
  readonly no: number;
  /** 문단마다 한 줄. */
  readonly texts: readonly string[];
  /** 발표자 노트 문단. */
  readonly notes: readonly string[];
}

export interface PptxText {
  readonly slides: readonly PptxSlide[];
}

const SLIDE = /^ppt\/slides\/slide(\d+)\.xml$/;
const SLIDE_RELS = /^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/;
const NOTES = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/;
const PRESENTATION = 'ppt/presentation.xml';
const PRESENTATION_RELS = 'ppt/_rels/presentation.xml.rels';
const SLIDE_FILE = /^slide(\d+)\.xml$/;

const BROKEN = 'PPTX 파일을 열 수 없습니다(깨진 파일이거나 PPTX 가 아닙니다). PowerPoint 에서 다시 저장해 올려 주세요.';

export function extractPptx(bytes: Uint8Array): PptxText {
  const files = unzip(bytes);
  const byNumber = Object.keys(files)
    .map((name) => SLIDE.exec(name)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
  if (byNumber.length === 0) {
    throw new InputError('PPTX 에 슬라이드가 없습니다(ppt/slides/ 의 slide 파일이 없음).');
  }
  const listed = presentationOrder(files).filter((no) => byNumber.includes(no));
  const slideNumbers = [...listed, ...byNumber.filter((no) => !listed.includes(no))];
  return {
    slides: slideNumbers.map((no) => {
      const notesXml = files[notesPath(files, no)];
      return {
        no,
        texts: paragraphs(text(files[`ppt/slides/slide${no}.xml`])),
        notes: notesXml === undefined ? [] : notesParagraphs(text(notesXml)),
      };
    }),
  };
}

/** 뽑은 글의 마크다운(`## 슬라이드 N`). Claude 가 Read 로 읽는다. */
export function pptxMarkdown(file: string, pptx: PptxText): string {
  const lines = [
    `# ${file} 의 슬라이드 글`,
    '',
    `슬라이드 ${pptx.slides.length}장. 서버가 올릴 때 뽑은 글이다(슬라이드 글과 발표자 노트).`,
    '',
  ];
  // 번호는 차례(1..장 수)다. 파일 번호(slide10)를 쓰면 띄엄띄엄일 때 Claude 가 인용한 번호가 장 수보다 커진다
  for (const [i, slide] of pptx.slides.entries()) {
    lines.push(`## 슬라이드 ${i + 1}`, '');
    if (slide.texts.length === 0) {
      lines.push('(글 없음)', '');
    } else {
      lines.push(...slide.texts.map((t) => `- ${t}`), '');
    }
    if (slide.notes.length > 0) {
      lines.push('발표자 노트:', '', ...slide.notes.map((n) => `> ${n}`), '');
    }
  }
  return lines.join('\n');
}

function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  let oversize: string | null = null;
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        const wanted =
          SLIDE.test(file.name) ||
          SLIDE_RELS.test(file.name) ||
          NOTES.test(file.name) ||
          file.name === PRESENTATION ||
          file.name === PRESENTATION_RELS;
        if (!wanted) {
          return false;
        }
        total += file.originalSize;
        if (file.originalSize > ENTRY_MAX_BYTES || total > TOTAL_MAX_BYTES) {
          oversize = file.name;
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new InputError(BROKEN);
  }
  if (oversize !== null) {
    throw new InputError(`PPTX 의 항목이 너무 큽니다(${oversize}). 슬라이드 글을 뽑지 않았습니다.`);
  }
  return files;
}

function text(data: Uint8Array | undefined): string {
  return data === undefined ? '' : strFromU8(data);
}

/*
 * XML 훑기. 글 뽑기는 올리기 요청 안에서 동기로 돌므로 입력 길이에 선형이어야 한다 — 정규식의 `[\s\S]*?<\/x>` 꼴은 닫히지
 * 않은 여는 태그가 많으면 자리마다 끝까지 다시 훑어 2차 시간이 된다(닫히지 않은 <a:p> 1MB 에 1분 넘게). 그래서 indexOf 로
 * 앞으로만 나아가며 한 번 훑는다. 같은 태그는 겹쳐 들어가지 않는다고 보고(<a:p>, <a:t>, <p:sp> 모두 그렇다), 여는 태그 뒤의
 * 첫 닫는 태그까지를 한 블록으로 본다(옛 정규식과 같은 뜻).
 */

interface Tag {
  /** 여는 태그 전체(`<a:p lvl="1">`). */
  readonly open: string;
  /** 안쪽 글. 스스로 닫힌 태그(`<a:p/>`)면 ''. */
  readonly inner: string;
}

/** `xml` 에서 이름이 `name` 인 요소들(여는 태그와 안쪽). 닫는 태그가 없으면 거기서 멈춘다. */
function elements(xml: string, name: string): Tag[] {
  const out: Tag[] = [];
  const close = `</${name}>`;
  let from = 0;
  for (;;) {
    const start = openTagAt(xml, name, from);
    if (start < 0) {
      break;
    }
    const end = xml.indexOf('>', start);
    if (end < 0) {
      break;
    }
    const open = xml.slice(start, end + 1);
    if (open.endsWith('/>')) {
      out.push({ open, inner: '' });
      from = end + 1;
      continue;
    }
    const stop = xml.indexOf(close, end + 1);
    // 닫는 태그가 뒤에 없으면 뒤의 어느 여는 태그도 닫히지 않는다 — 더 볼 것이 없다
    if (stop < 0) {
      break;
    }
    out.push({ open, inner: xml.slice(end + 1, stop) });
    from = stop + close.length;
  }
  return out;
}

/** `from` 부터 `<name` 다음 글자가 공백, `>`, `/` 인 첫 자리(`<a:pPr` 같은 다른 이름은 건너뛴다). 없으면 -1. */
function openTagAt(xml: string, name: string, from: number): number {
  const head = `<${name}`;
  let i = xml.indexOf(head, from);
  while (i >= 0) {
    const next = xml.charAt(i + head.length);
    if (next === '>' || next === '/' || next === ' ' || next === '\t' || next === '\n' || next === '\r') {
      return i;
    }
    i = xml.indexOf(head, i + head.length);
  }
  return -1;
}

/** 태그 하나에서 속성 값(`name="값"`). 앞 글자가 공백인 것만 본다(`xType=` 같은 다른 이름 제외). */
function attr(tag: string, name: string): string | null {
  const key = `${name}="`;
  let i = tag.indexOf(key);
  while (i >= 0) {
    const before = tag.charAt(i - 1);
    if (before === ' ' || before === '\t' || before === '\n' || before === '\r') {
      const end = tag.indexOf('"', i + key.length);
      return end < 0 ? null : tag.slice(i + key.length, end);
    }
    i = tag.indexOf(key, i + key.length);
  }
  return null;
}

/**
 * 발표 순서의 슬라이드 파일 번호. `<p:sldId r:id>` 를 presentation rels 의 slide 관계로 파일(`slides/slide<N>.xml`)에
 * 잇는다. 잇지 못한 것과 겹치는 번호는 뺀다. 목록이 없으면 빈 배열.
 */
function presentationOrder(files: Record<string, Uint8Array>): number[] {
  const targets = new Map<string, number>();
  for (const { open } of elements(text(files[PRESENTATION_RELS]), 'Relationship')) {
    const id = attr(open, 'Id');
    const type = attr(open, 'Type');
    const target = attr(open, 'Target');
    const no = SLIDE_FILE.exec(target?.split('/').pop() ?? '')?.[1];
    if (id !== null && type?.endsWith('/slide') && no !== undefined) {
      targets.set(id, Number(no));
    }
  }
  const out: number[] = [];
  for (const { open } of elements(text(files[PRESENTATION]), 'p:sldId')) {
    const no = targets.get(attr(open, 'r:id') ?? '');
    if (no !== undefined && !out.includes(no)) {
      out.push(no);
    }
  }
  return out;
}

/** 슬라이드 rels 의 notesSlide 관계가 가리키는 노트 항목(없으면 같은 번호). */
function notesPath(files: Record<string, Uint8Array>, no: number): string {
  const rels = text(files[`ppt/slides/_rels/slide${no}.xml.rels`]);
  for (const { open } of elements(rels, 'Relationship')) {
    const type = attr(open, 'Type');
    const target = attr(open, 'Target');
    if (type?.endsWith('/notesSlide') && target !== null) {
      const name = target.split('/').pop() ?? '';
      return `ppt/notesSlides/${name}`;
    }
  }
  return `ppt/notesSlides/notesSlide${no}.xml`;
}

/** 문단(`<a:p>`)마다 글 조각(`<a:t>`)을 이어 한 줄. 빈 문단은 뺀다. */
function paragraphs(xml: string): string[] {
  const out: string[] = [];
  for (const p of elements(xml, 'a:p')) {
    const line = elements(p.inner, 'a:t')
      .map((t) => decodeXml(t.inner))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (line !== '') {
      out.push(line);
    }
  }
  return out;
}

/** 노트: 본문 자리(`<p:ph type="body">`) 도형의 문단만. 본문 자리를 못 찾으면 필드(쪽 번호)를 뺀 모든 문단. */
function notesParagraphs(xml: string): string[] {
  const bodies = elements(xml, 'p:sp').filter((sp) => elements(sp.inner, 'p:ph').some((ph) => attr(ph.open, 'type') === 'body'));
  if (bodies.length > 0) {
    return bodies.flatMap((sp) => paragraphs(sp.inner));
  }
  return paragraphs(withoutElements(xml, 'a:fld'));
}

/** `name` 요소를 통째로 뺀 글. 닫히지 않은 마지막 요소는 그대로 둔다. */
function withoutElements(xml: string, name: string): string {
  const close = `</${name}>`;
  let out = '';
  let from = 0;
  for (;;) {
    const start = openTagAt(xml, name, from);
    if (start < 0) {
      break;
    }
    const stop = xml.indexOf(close, start);
    if (stop < 0) {
      break;
    }
    out += xml.slice(from, start);
    from = stop + close.length;
  }
  return out + xml.slice(from);
}

function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, code: string) => {
    switch (code) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default: {
        const point = code.startsWith('#x') ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
        // 잘못된 번호(유니코드 밖)는 글자 그대로 둔다 — 던지면 파일 하나 때문에 올리기가 실패한다
        return point >= 0 && point <= 0x10ffff ? String.fromCodePoint(point) : `&${code};`;
      }
    }
  });
}
