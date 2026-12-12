import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ReferenceRow } from '../db/schema.ts';
import { REFERENCES_DIR } from './pdf-file.ts';

/**
 * `references/references.bib` 와 `references/notes/<키>.md` 는 기록에서 서버가 다시 만든다(Claude 가 직접 쓰지 않는다).
 */
export const BIB_FILE = `${REFERENCES_DIR}/references.bib`;
export const NOTES_DIR = `${REFERENCES_DIR}/notes`;
const GENERATED = '서버가 기록에서 만든 파일입니다. 고쳐도 다음 기록 때 다시 쓰입니다.';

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

/** 프로젝트의 참고 문헌 전부로 bib 파일 내용을 만든다(키 순서). */
export function renderBib(refs: readonly ReferenceRow[]): string {
  const entries = [...refs]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((r) => (r.bibtex !== null ? (withCitationKey(r.bibtex, r.key) ?? fallbackEntry(r)) : fallbackEntry(r)));
  return `% ${GENERATED}\n\n${entries.join('\n\n')}\n`;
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
    `<!-- ${GENERATED} -->`,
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
 * 노트와 bib 를 기록에 맞춰 다시 쓴다. 기록에 없는 키의 노트(지운 참고 문헌)는 지운다 — 이 폴더는 서버만 쓴다.
 */
export function writeBibAndNotes(root: string, refs: readonly ReferenceRow[]): void {
  const notesDir = join(root, NOTES_DIR);
  mkdirSync(notesDir, { recursive: true });
  const keep = new Set(refs.map((r) => `${r.key}.md`));
  for (const name of readdirSync(notesDir)) {
    if (name.endsWith('.md') && !keep.has(name)) {
      rmSync(join(notesDir, name), { force: true });
    }
  }
  for (const ref of refs) {
    writeFileSync(join(notesDir, `${ref.key}.md`), renderNote(ref), 'utf8');
  }
  const bib = join(root, BIB_FILE);
  if (refs.length === 0 && !existsSync(bib)) {
    return;
  }
  writeFileSync(bib, renderBib(refs), 'utf8');
}
