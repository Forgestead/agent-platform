import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { ReferenceRow } from '../db/schema.ts';
import { ensureDirInside, existsNoFollow, hasMark, removeIfMarked, writeInside } from '../project/safe-write.ts';
import { REFERENCES_DIR } from './pdf-file.ts';

/**
 * `references/references.bib` 와 `references/notes/<키>.md` 는 기록에서 서버가 다시 만든다(Claude 가 직접 쓰지 않는다).
 * 서버가 만든 파일은 첫 줄의 표식으로 알아보고, 표식이 없는 파일(사람이 쓴 것)은 지우거나 덮지 않는다.
 */
export const BIB_FILE = `${REFERENCES_DIR}/references.bib`;
/** 사람이 관리하는 `references.bib` 가 이미 있을 때 서버가 대신 쓰는 bib. */
export const SERVER_BIB_FILE = `${REFERENCES_DIR}/research-agent.bib`;
export const NOTES_DIR = `${REFERENCES_DIR}/notes`;
const GENERATED = '서버가 기록에서 만든 파일입니다. 고쳐도 다음 기록 때 다시 쓰입니다.';
/** 서버가 만든 bib 와 노트의 첫 줄 표식. */
export const BIB_MARK = `% ${GENERATED}`;
export const NOTE_MARK = `<!-- ${GENERATED} -->`;

/** BibTeX 의 인용 키를 참고 문헌 키로 바꾼다(노트 이름과 같게). 항목 꼴이 아니면 null. */
export function withCitationKey(bibtex: string, key: string): string | null {
  const text = bibtex.trim();
  const head = /^@\s*([A-Za-z]+)\s*([{(])\s*([^,\s]*)\s*,/.exec(text);
  if (head === null) {
    return null;
  }
  return `@${head[1]?.toLowerCase()}${head[2]}${key},${text.slice(head[0].length)}`;
}

/** BibTeX 값 안의 중괄호를 짝이 맞게 막는다. */
function bibValue(s: string): string {
  return s.replace(/[{}]/g, '');
}

/** 기록에 BibTeX 가 없으면(링크만, 분석 전) 아는 칸으로 `@misc` 를 만든다. */
export function fallbackEntry(ref: ReferenceRow): string {
  const fields: string[] = [`  title = {${bibValue(ref.title)}}`];
  if (ref.authors.length > 0) {
    fields.push(`  author = {${bibValue(ref.authors.join(' and '))}}`);
  }
  if (ref.year !== null) {
    fields.push(`  year = {${ref.year}}`);
  }
  if (ref.venue !== null && ref.venue !== '') {
    fields.push(`  howpublished = {${bibValue(ref.venue)}}`);
  }
  if (ref.url !== null && ref.url !== '') {
    fields.push(`  url = {${bibValue(ref.url)}}`);
  }
  return `@misc{${ref.key},\n${fields.join(',\n')}\n}`;
}

/** 참고 문헌 하나의 BibTeX 항목: 기록의 BibTeX 에 인용 키를 맞춘 것, 없거나 꼴이 아니면 `@misc`. */
export function bibEntry(ref: ReferenceRow): string {
  return ref.bibtex !== null ? (withCitationKey(ref.bibtex, ref.key) ?? fallbackEntry(ref)) : fallbackEntry(ref);
}

/** 항목들만(키 순서, 빈 줄로 잇는다). 화면의 「.bib 내려받기」가 그대로 준다. 참고 문헌이 없으면 빈 글. */
export function renderBibEntries(refs: readonly ReferenceRow[]): string {
  const entries = [...refs].sort((a, b) => a.key.localeCompare(b.key)).map(bibEntry);
  return entries.length === 0 ? '' : `${entries.join('\n\n')}\n`;
}

/** 프로젝트의 참고 문헌 전부로 폴더의 bib 파일 내용을 만든다(서버 표식 + 항목들). */
export function renderBib(refs: readonly ReferenceRow[]): string {
  return `${BIB_MARK}\n\n${renderBibEntries(refs)}`;
}

const section = (title: string, body: string | null | undefined) =>
  body === null || body === undefined || body.trim() === '' ? [] : [`## ${title}`, '', body.trim(), ''];

/** 논문 노트(마크다운). 분석이 없으면 서지 정보만. */
export function renderNote(ref: ReferenceRow): string {
  const a = ref.analysis;
  const meta = [
    `- 키: \`${ref.key}\``,
    ref.authors.length > 0 ? `- 저자: ${ref.authors.join(', ')}` : null,
    ref.year !== null || ref.venue !== null ? `- 연도, 출처: ${[ref.year, ref.venue].filter((x) => x !== null && x !== '').join(', ')}` : null,
    ref.url !== null ? `- 주소: ${ref.url}` : null,
    ref.file !== null ? `- 파일: \`${ref.file}\`` : null,
  ].filter((x): x is string => x !== null);
  const metrics = a !== null && a.metrics.length > 0 ? a.metrics.map((m) => `- ${m.name}: ${m.value}`).join('\n') : null;
  return [
    NOTE_MARK,
    `# ${ref.title}`,
    '',
    ...meta,
    '',
    ...(a === null
      ? ['아직 분석하지 않았습니다.', '']
      : [
          ...section('문제', a.problem),
          ...section('방법', a.method),
          ...section('데이터', a.data),
          ...section('결과', a.results),
          ...section('지표', metrics),
          ...section('한계', a.limitations),
          ...section('키워드', a.keywords.join(', ')),
        ]),
  ].join('\n');
}

/**
 * 서버가 이번에 쓸 bib 파일(프로젝트 기준 경로). `references.bib` 가 사람이 관리하는 파일(서버 표식 없음, 링크 포함)이면
 * 덮지 않고 {@link SERVER_BIB_FILE} 에 쓴다.
 */
export function bibTarget(root: string): string {
  const bib = join(root, BIB_FILE);
  return existsNoFollow(bib) && !hasMark(bib, BIB_MARK) ? SERVER_BIB_FILE : BIB_FILE;
}

/**
 * 노트와 bib 를 기록에 맞춰 다시 쓴다.
 * - 지우기는 서버 표식이 있는 노트만(기록에 없는 키 = 지운 참고 문헌). 사람이 쓴 노트는 지우지도 덮지도 않는다.
 * - `references/`, `references/notes/` 가 링크면 쓰지 않는다(밖을 지우거나 쓰는 길을 막는다).
 *
 * @throws InputError 경로에 링크가 끼어 있을 때
 */
export function writeBibAndNotes(root: string, refs: readonly ReferenceRow[]): void {
  const notesDir = ensureDirInside(root, NOTES_DIR);
  const keep = new Set(refs.map((r) => `${r.key}.md`));
  for (const name of readdirSync(notesDir)) {
    if (name.endsWith('.md') && !keep.has(name)) {
      removeIfMarked(join(notesDir, name), NOTE_MARK);
    }
  }
  for (const ref of refs) {
    const file = join(notesDir, `${ref.key}.md`);
    if (existsNoFollow(file) && !hasMark(file, NOTE_MARK)) {
      continue;
    }
    writeInside(root, `${NOTES_DIR}/${ref.key}.md`, renderNote(ref));
  }
  const target = bibTarget(root);
  if (refs.length === 0 && !existsNoFollow(join(root, target))) {
    return;
  }
  writeInside(root, target, renderBib(refs));
}
