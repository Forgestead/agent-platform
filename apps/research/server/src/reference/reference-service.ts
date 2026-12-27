import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, eq, like } from 'drizzle-orm';

import type { AddedBy, PaperAnalysis, ReferenceStatus } from '../api/research.ts';
import type { ResearchDb } from '../db/open.ts';
import { reference, type ReferenceRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { insideRoot } from '../project/paths.ts';
import type { ProjectService } from '../project/project-service.ts';
import { cleanMemo } from '../record/memo.ts';
import { NOTES_DIR, withCitationKey, writeBibAndNotes } from './bib.ts';
import { excludeReferences } from './git-exclude.ts';
import { checkPdf, hasPdfExtension, referenceKey, REFERENCES_DIR, savePdf } from './pdf-file.ts';

/** 참고 문헌의 서지 정보(올릴 때 아는 만큼). */
export interface ReferenceMeta {
  readonly title?: string | null;
  readonly authors?: readonly string[];
  readonly year?: number | null;
  readonly venue?: string | null;
  readonly url?: string | null;
  /** 초록 요약(검색이 남긴 것). */
  readonly summary?: string | null;
}

/** `save_paper_analysis` 의 입력. */
export interface AnalysisInput extends PaperAnalysis {
  readonly referenceId: number;
  readonly title: string;
  readonly authors: readonly string[];
  readonly year: number | null;
  readonly venue: string | null;
  readonly bibtex: string;
}

/** 참고 문헌: PDF 올리기, 링크만 넣기, 분석 기록, bib 와 노트 다시 쓰기. */
export class ReferenceService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #projects: ProjectService;

  constructor(db: ResearchDb, events: RecordEvents, projects: ProjectService) {
    this.#db = db;
    this.#events = events;
    this.#projects = projects;
  }

  /** PDF 를 검사하고 `references/` 에 저장해 `NEW` 참고 문헌을 만든다. 분석 접수는 부르는 쪽이 한다. */
  addPdf(projectId: number, fileName: string, bytes: Uint8Array, addedBy: AddedBy = 'USER', meta: ReferenceMeta = {}): ReferenceRow {
    const root = this.#projects.requireFolder(projectId).root;
    checkPdf(fileName, bytes);
    const file = savePdf(root, fileName, bytes);
    return this.#insert(projectId, file, addedBy, meta, 'NEW', null);
  }

  /** 링크만 있던 참고 문헌에 PDF 를 붙인다. 인용 키, 메모, 비교는 그대로다. 분석 접수는 부르는 쪽이 한다. */
  attachPdf(id: number, fileName: string, bytes: Uint8Array): ReferenceRow {
    const row = this.get(id);
    if (row.file !== null) {
      throw new InputError('이미 PDF가 있는 참고 문헌입니다.');
    }
    const root = this.#projects.requireFolder(row.projectId).root;
    checkPdf(fileName, bytes);
    const file = savePdf(root, fileName, bytes);
    this.#db.update(reference).set({ file, status: 'NEW', note: null }).where(eq(reference.id, id)).run();
    this.rewriteFiles(row.projectId);
    this.#events.publish(row.projectId, 'reference', id);
    return this.get(id);
  }

  /** PDF 없이 서지 정보만 넣는다(후보에 PDF 주소가 없거나 받지 못했을 때). 이유는 화면에 보인다. */
  addLinkOnly(projectId: number, meta: ReferenceMeta, note: string, addedBy: AddedBy = 'SEARCH'): ReferenceRow {
    this.#projects.requireFolder(projectId);
    return this.#insert(projectId, null, addedBy, meta, 'LINK_ONLY', note);
  }

  /** `references/` 에 사람이 직접 넣은 PDF 중 아직 등록하지 않은 것을 등록한다. */
  scanFolder(projectId: number): ReferenceRow[] {
    const root = this.#projects.requireFolder(projectId).root;
    const dir = join(root, REFERENCES_DIR);
    if (!existsSync(dir)) {
      return [];
    }
    const known = new Set(this.list(projectId).map((r) => r.file));
    const added: ReferenceRow[] = [];
    for (const name of readdirSync(dir).sort()) {
      const file = `${REFERENCES_DIR}/${name}`;
      if (!hasPdfExtension(name) || known.has(file)) {
        continue;
      }
      try {
        checkPdf(name, readFileSync(join(dir, name)));
      } catch {
        continue;
      }
      added.push(this.#insert(projectId, file, 'USER', {}, 'NEW', null));
    }
    return added;
  }

  /**
   * 다른 프로젝트의 참고 문헌을 서지, 분석, 메모, PDF 까지 복사한다. 비교는 주장마다 달라 옮기지 않는다. PDF 를 읽지 못한 문헌은
   * 링크만 있는 것으로 넣는다.
   */
  copyFrom(fromId: number, toId: number, read: (file: string) => { readonly name: string; readonly bytes: Uint8Array } | null): void {
    const { root } = this.#projects.requireFolder(toId);
    const taken = new Set(this.list(toId).map((r) => r.key));
    for (const { id: _id, projectId: _p, createdAt: _at, ...from } of this.list(fromId)) {
      const pdf = from.file === null ? null : read(from.file);
      const key = referenceKey(from.key, taken);
      taken.add(key);
      const lost = from.file !== null && pdf === null;
      // 앞 연구에서 돌던 분석은 넘어오지 않는다
      const status = lost && from.status !== 'DONE' ? 'LINK_ONLY' : from.status === 'ANALYZING' ? 'NEW' : from.status;
      this.#db
        .insert(reference)
        .values({
          ...from,
          projectId: toId,
          key,
          file: pdf === null ? null : savePdf(root, pdf.name, pdf.bytes),
          bibtex: from.bibtex === null ? null : withCitationKey(from.bibtex, key),
          status,
          note: lost ? '앞 연구의 폴더에서 PDF를 찾지 못했습니다.' : from.note,
        })
        .run();
    }
    this.rewriteFiles(toId);
    this.#events.publish(toId, 'reference');
  }

  #insert(
    projectId: number,
    file: string | null,
    addedBy: AddedBy,
    meta: ReferenceMeta,
    status: ReferenceStatus,
    note: string | null,
  ): ReferenceRow {
    const taken = new Set(this.list(projectId).map((r) => r.key));
    const stem = file === null ? '' : (file.split('/').pop() ?? '').replace(/\.pdf$/i, '');
    const title = meta.title?.trim() || stem || '제목 없음';
    const key = referenceKey(keySource(meta, stem || title), taken);
    const row = this.#db
      .insert(reference)
      .values({
        projectId,
        key,
        file,
        title,
        authors: [...(meta.authors ?? [])],
        year: meta.year ?? null,
        venue: meta.venue ?? null,
        url: meta.url ?? null,
        summary: meta.summary ?? null,
        status,
        addedBy,
        note,
      })
      .returning()
      .get();
    this.rewriteFiles(projectId);
    this.#events.publish(projectId, 'reference', row.id);
    return row;
  }

  list(projectId: number): ReferenceRow[] {
    return this.#db.select().from(reference).where(eq(reference.projectId, projectId)).orderBy(reference.id).all();
  }

  get(id: number): ReferenceRow {
    const row = this.#db.select().from(reference).where(eq(reference.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`참고 문헌 ${id}이 없습니다.`);
    }
    return row;
  }

  /** 그 프로젝트의 참고 문헌. 다른 프로젝트 것이면 이유를 담은 `InputError`(맞춤 도구가 Claude 에게 돌려준다). */
  inProject(projectId: number, id: number): ReferenceRow {
    const row = this.#db
      .select()
      .from(reference)
      .where(and(eq(reference.id, id), eq(reference.projectId, projectId)))
      .get();
    if (row === undefined) {
      const ids = this.list(projectId).map((r) => r.id);
      throw new InputError(`이 프로젝트에 참고 문헌 id ${id}가 없습니다. 있는 id: ${ids.join(', ') || '없음'}`);
    }
    return row;
  }

  setStatus(id: number, status: ReferenceStatus, note: string | null = null): void {
    const row = this.get(id);
    this.#db.update(reference).set({ status, note }).where(eq(reference.id, id)).run();
    this.#events.publish(row.projectId, 'reference', id);
  }

  /** 내 메모(사람이 서재에서 적는다). 빈 글이면 지운다. */
  setMemo(id: number, memo: string): ReferenceRow {
    const row = this.get(id);
    this.#db
      .update(reference)
      .set({ memo: cleanMemo(memo) })
      .where(eq(reference.id, id))
      .run();
    this.#events.publish(row.projectId, 'reference', id);
    return this.get(id);
  }

  /** 분석 기록(`save_paper_analysis`): 서지와 분석을 갱신하고 `DONE`, 노트와 bib 를 다시 쓴다. */
  saveAnalysis(projectId: number, input: AnalysisInput, jobId: number | null = null): ReferenceRow {
    const ref = this.inProject(projectId, input.referenceId);
    const bibtex = withCitationKey(input.bibtex, ref.key);
    if (bibtex === null) {
      throw new InputError('bibtex는 `@article{키, title = {...}, ...}` 꼴의 BibTeX 항목 하나여야 합니다.');
    }
    const analysis: PaperAnalysis = {
      problem: input.problem,
      method: input.method,
      data: input.data,
      results: input.results,
      metrics: input.metrics.map((m) => ({ name: m.name, value: m.value })),
      limitations: input.limitations,
      keywords: [...input.keywords],
    };
    this.#db
      .update(reference)
      .set({
        title: input.title,
        authors: [...input.authors],
        year: input.year,
        venue: input.venue,
        analysis,
        bibtex,
        status: 'DONE',
        note: null,
      })
      .where(eq(reference.id, ref.id))
      .run();
    const filesFailed = this.rewriteFiles(projectId);
    if (filesFailed !== null) {
      // 분석은 DONE 으로 두고, 파일을 못 쓴 까닭을 서재의 분석 상태 칸에 보인다
      this.#db.update(reference).set({ note: filesFailed }).where(eq(reference.id, ref.id)).run();
    }
    this.#events.publish(projectId, 'reference', ref.id, jobId);
    return this.get(ref.id);
  }

  /** 등록을 지운다. PDF 는 사용자 파일이라 그대로 두고, 서버가 만든 노트와 bib 는 다시 쓴다. */
  remove(id: number): void {
    const row = this.get(id);
    this.#db.delete(reference).where(eq(reference.id, id)).run();
    this.rewriteFiles(row.projectId);
    this.#events.publish(row.projectId, 'reference', id);
  }

  /** 노트 하나(화면의 펼친 줄). 파일이 없거나 폴더 밖일 수 있는 링크면 null. */
  readNote(id: number): string | null {
    const root = this.#projects.get(this.get(id).projectId).root;
    const file = join(root, NOTES_DIR, `${this.get(id).key}.md`);
    if (!existsSync(file) || lstatSync(file).isSymbolicLink() || insideRoot(root, file) === null) {
      return null;
    }
    return readFileSync(file, 'utf8');
  }

  /**
   * 노트와 bib 를 기록에 맞춰 다시 쓴다. 폴더에 링크가 끼어 있어 쓰지 못하면 기록은 그대로 두고(분석 기록이 파일 문제로
   * 사라지지 않게) 로그에 남기고 그 이유를 돌려준다. 분석 기록은 이 이유를 참고 문헌 메모와 도구 결과로 화면에 알린다.
   * 제대로 썼으면 앞서 남긴 그 메모(「노트와 bib 를 쓰지 못했습니다」)를 지운다(다른 메모는 둔다).
   *
   * @returns 쓰지 못했으면 이유, 썼으면 null
   */
  rewriteFiles(projectId: number): string | null {
    const project = this.#projects.get(projectId);
    if (!existsSync(project.root)) {
      return null;
    }
    excludeReferences(project.root);
    try {
      writeBibAndNotes(project.root, this.list(projectId));
    } catch (e) {
      const why = `${FILES_FAILED}: ${e instanceof Error ? e.message : String(e)}`;
      log.warn(`${why} (프로젝트 ${projectId})`);
      return why;
    }
    const cleared = this.#db
      .update(reference)
      .set({ note: null })
      .where(and(eq(reference.projectId, projectId), like(reference.note, `${FILES_FAILED}%`)))
      .returning({ id: reference.id })
      .all();
    for (const { id } of cleared) {
      this.#events.publish(projectId, 'reference', id);
    }
    return null;
  }
}

/** 노트와 bib 를 쓰지 못했을 때 참고 문헌 메모의 머리(다음에 제대로 쓰면 이 머리의 메모만 지운다). */
const FILES_FAILED = '노트와 bib를 쓰지 못했습니다';

/** 키 재료: 첫 저자의 성 + 연도가 있으면 그것, 없으면 파일 이름이나 제목. */
function keySource(meta: ReferenceMeta, fallback: string): string {
  const first = meta.authors?.[0]?.trim();
  if (first !== undefined && first !== '' && meta.year != null) {
    const family = first.includes(',') ? (first.split(',')[0] ?? first) : (first.split(/\s+/).pop() ?? first);
    if (/[a-z]/i.test(family)) {
      return `${family}${meta.year}`;
    }
  }
  return fallback;
}
