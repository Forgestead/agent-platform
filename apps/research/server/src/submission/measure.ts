import { inflateSync } from 'node:zlib';

import type { FormCheck, VenueLimits } from '../api/submission.ts';
import type { PaperFile } from '../paper/manuscript.ts';
import { sentencesOf } from '../paper/manuscript.ts';

/** 투고본에서 서버가 직접 재는 것. 세어서 알 수 있는 것은 에이전트에게 맡기지 않는다. */

/** 한 단(약 88mm)에 300dpi 로 인쇄할 때 필요한 가로 픽셀. */
const COLUMN_PIXELS = 1040;

export interface PaperParts {
  readonly texts: readonly PaperFile[];
  readonly pdfs: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly images: readonly { readonly path: string; readonly bytes: Uint8Array }[];
}

/** PDF 의 쪽수. 압축한 객체 묶음 안의 쪽도 센다. 읽지 못하면 null. */
export function pdfPages(bytes: Uint8Array): number | null {
  const raw = Buffer.from(bytes);
  const source = raw.toString('latin1');
  if (!source.startsWith('%PDF')) {
    return null;
  }
  const count = (text: string) => [...text.matchAll(/\/Type\s*\/Page(?![A-Za-z])/g)].length;
  // 스트림 안의 글자(본문)는 세지 않고, 객체 묶음(ObjStm)만 풀어서 센다
  let pages = 0;
  let from = 0;
  for (const m of source.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    if (m.index < from || source.slice(m.index - 3, m.index) === 'end') {
      continue;
    }
    const end = source.indexOf('endstream', start);
    if (end < 0) {
      break;
    }
    const head = source.slice(from, m.index);
    pages += count(head);
    if (/\/Type\s*\/ObjStm/.test(head.slice(head.lastIndexOf(' obj')))) {
      try {
        pages += count(inflateSync(raw.subarray(start, end), { finishFlush: 2 }).toString('latin1'));
      } catch {
        return null;
      }
    }
    from = end;
  }
  pages += count(source.slice(from));
  return pages === 0 ? null : pages;
}

/** PNG, JPEG 의 가로세로 픽셀. */
export function imageSize(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  const b = Buffer.from(bytes);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) {
    return null;
  }
  for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
    const kind = b[i + 1] ?? 0;
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
      return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

const ABSTRACT = /^(?:[\dIVX]+\.?\s*)?(?:국문\s*|영문\s*|한글\s*)?(?:초\s*록|요\s*약|요\s*지|abstract)\s*$/i;

/** 초록의 글. 국문과 영문이 따로 있으면 따로. */
export function abstractsOf(file: PaperFile): string[] {
  const found = [...file.text.matchAll(/\\begin\{abstract\}([\s\S]*?)\\end\{abstract\}/g)].map((m) =>
    (m[1] ?? '')
      .replace(/(?<!\\)%.*$/gm, '')
      .replace(/\s+/g, ' ')
      .trim(),
  );
  const sections = new Map<string, string[]>();
  for (const s of sentencesOf(file).filter((x) => ABSTRACT.test(x.section))) {
    sections.set(s.section, [...(sections.get(s.section) ?? []), s.text]);
  }
  return [...found, ...[...sections.values()].map((l) => l.join(' '))].filter((t) => t !== '');
}

export const wordCount = (text: string) => text.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length;
export const charCount = (text: string) => [...text.replace(/\s/g, '')].length;

/** 익명 심사에서 저자가 드러나는 자리. */
export function identityClues(files: readonly PaperFile[]): string[] {
  const kinds: readonly (readonly [string, RegExp])[] = [
    ['이메일 주소', /[\w.+-]+@[\w-]+\.[\w.-]+/],
    ['코드 저장소 주소', /(?:github\.com|gitlab\.com|bitbucket\.org)\/[\w.-]+/i],
    ['ORCID', /orcid\.org|\b\d{4}-\d{4}-\d{4}-\d{3}[\dX]\b/i],
    ['감사의 글', /^(?:#{1,6}\s*|\\section\*?\{)?\s*(?:감사의\s*글|사사|acknowledg(?:e?ments?)?)/i],
    ['저자 이름', /\\author\b/],
    ['자기 인용 표현', /(?:저자|필자)(?:들)?의\s*(?:이전|선행|앞선)\s*연구|our (?:previous|prior|earlier) work/i],
  ];
  return files.flatMap((f) =>
    f.text.split(/\r?\n/).flatMap((line, i) => {
      const hit = kinds.filter(([, re]) => re.test(line)).map(([name]) => name);
      return hit.length === 0 ? [] : [`${f.path} ${i + 1}행: ${hit.join(', ')}`];
    }),
  );
}

const some = (list: readonly string[], max = 8) =>
  list.length <= max ? list.join(' / ') : `${list.slice(0, max).join(' / ')} 외 ${list.length - max}곳`;
const stem = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');

export function measure(parts: PaperParts, limits: VenueLimits): FormCheck[] {
  const out: FormCheck[] = [];
  const add = (state: FormCheck['state'], label: string, note: string) => out.push({ by: 'server', state, label, note });
  const against = (label: string, unit: string, value: number, max: number | null) =>
    add(
      max === null ? 'info' : value > max ? 'bad' : 'ok',
      label,
      `${value.toLocaleString('en-US')}${unit}${max === null ? '' : `, 규정은 ${max.toLocaleString('en-US')}${unit}까지`}`,
    );

  // 그림도 PDF 일 수 있다. 원고와 이름이 같은 것이 있으면 그것을, 없으면 두 쪽이 넘는 것을 본다
  const names = new Set(parts.texts.map((t) => stem(t.path)));
  const counted = parts.pdfs.map((p) => ({ path: p.path, pages: pdfPages(p.bytes) }));
  const own = counted.filter((p) => names.has(stem(p.path)));
  const papers = own.length > 0 ? own : counted.filter((p) => (p.pages ?? 0) > 1);
  for (const p of papers) {
    if (p.pages === null) {
      add('warn', '쪽수', `${p.path}의 쪽수를 읽지 못했습니다. 직접 확인해 주세요.`);
    } else {
      against(`쪽수(${p.path})`, '쪽', p.pages, limits.maxPages);
    }
  }
  if (papers.length === 0) {
    add(
      limits.maxPages === null ? 'info' : 'warn',
      '쪽수',
      `투고본에 원고 PDF가 없어 쪽수를 재지 못했습니다.${limits.maxPages === null ? '' : ` 규정은 ${limits.maxPages}쪽까지입니다. 투고 양식으로 만든 PDF에서 확인해 주세요.`}`,
    );
  }

  const body = parts.texts.flatMap((f) => sentencesOf(f).map((s) => s.text)).join(' ');
  against('본문 단어 수', '단어', wordCount(body), limits.maxWords);

  const abstracts = parts.texts.flatMap(abstractsOf);
  if (abstracts.length === 0) {
    add('warn', '초록', '원고에서 초록을 찾지 못했습니다. 제목이 「초록」, 「요약」, 「Abstract」인 절을 초록으로 봅니다.');
  }
  abstracts.forEach((a, i) => {
    const label = abstracts.length === 1 ? '초록' : `초록 ${i + 1}`;
    // 글자 수 규정은 국문 초록에, 단어 수 규정은 영문 초록에 있다. 한쪽만 있으면 그것으로 본다
    const korean = /[가-힣]/.test(a);
    const useChars = limits.abstractChars !== null && (korean || limits.abstractWords === null);
    if (useChars) {
      against(`${label} 글자 수`, '자', charCount(a), limits.abstractChars);
    } else {
      against(`${label} 단어 수`, '단어', wordCount(a), limits.abstractWords);
    }
  });

  const small = parts.images.flatMap((x) => {
    const size = imageSize(x.bytes);
    return size === null || size.width >= COLUMN_PIXELS ? [] : [`${x.path}(가로 ${size.width}px)`];
  });
  if (parts.images.length > 0) {
    add(
      small.length === 0 ? 'ok' : 'warn',
      '그림 해상도',
      small.length === 0
        ? `그림 ${parts.images.length}개가 한 단 너비에서 300dpi 이상입니다.`
        : `한 단 너비로 인쇄하면 300dpi보다 낮습니다: ${some(small)}`,
    );
  }

  if (limits.anonymous === true) {
    const clues = identityClues(parts.texts);
    add(
      clues.length === 0 ? 'ok' : 'bad',
      '저자 정보',
      clues.length === 0 ? '원고에서 저자가 드러나는 내용을 찾지 못했습니다.' : some(clues),
    );
    add(
      'warn',
      '공개 저장소',
      '연구 저장소가 공개되어 있으면 제목이나 코드 검색으로 저자가 드러날 수 있습니다. 공개 범위를 확인해 주세요.',
    );
  }
  return out;
}
