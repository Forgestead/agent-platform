import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { and, desc, eq } from 'drizzle-orm';

import type { CandidateState } from '../api/research.ts';
import type { ResearchDb } from '../db/database.ts';
import { candidate, type CandidateRow, type ReferenceRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectService } from '../project/project-service.ts';
import { type Downloaded, DownloadError } from './download.ts';
import type { ReferenceService } from './reference-service.ts';

/** `add_candidate` 의 입력. */
export interface CandidateInput {
  readonly title: string;
  readonly authors: readonly string[];
  readonly year: number | null;
  readonly venue: string | null;
  readonly url: string;
  readonly pdfUrl: string | null;
  readonly summary: string;
  readonly reason: string;
  readonly relevance: number;
}

export interface AcceptResult {
  readonly reference: ReferenceRow;
  /** PDF 없이 링크만 넣었다. */
  readonly linkOnly: boolean;
  /** 링크만 넣은 이유. */
  readonly reason: string | null;
}

export interface CandidateDeps {
  readonly download: (url: string) => Promise<Downloaded>;
  /** PDF 를 받아 만든 참고 문헌의 분석을 접수한다. */
  readonly analyze: (ref: ReferenceRow) => void;
}

/** 검색 후보: 기록(합치기), 「추가」(내려받기 또는 링크만), 「무시」. */
export class CandidateService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #projects: ProjectService;
  readonly #references: ReferenceService;
  readonly #deps: CandidateDeps;

  constructor(db: ResearchDb, events: RecordEvents, projects: ProjectService, references: ReferenceService, deps: CandidateDeps) {
    this.#db = db;
    this.#events = events;
    this.#projects = projects;
    this.#references = references;
    this.#deps = deps;
  }

  /**
   * 후보를 남긴다. 같은 주소나 같은 제목(대소문자, 기호 무시)의 후보가 있으면 새로 만들지 않고 그것을 고친다
   * (상태는 그대로 — 무시한 후보가 다시 떠오르지 않게).
   */
  record(projectId: number, input: CandidateInput, jobId: number | null = null): { readonly row: CandidateRow; readonly merged: boolean } {
    this.#projects.get(projectId);
    const same = this.list(projectId).find((c) => sameUrl(c.url, input.url) || sameTitle(c.title, input.title));
    const values = {
      title: input.title,
      authors: [...input.authors],
      year: input.year,
      venue: input.venue,
      url: input.url,
      pdfUrl: input.pdfUrl,
      summary: input.summary,
      reason: input.reason,
      relevance: input.relevance,
    };
    if (same !== undefined) {
      // 새 기록에 빠진 칸(PDF 주소, 연도, 출처)은 있던 값을 지킨다
      const merged = { ...values, year: values.year ?? same.year, venue: values.venue ?? same.venue, pdfUrl: values.pdfUrl ?? same.pdfUrl };
      this.#db.update(candidate).set(merged).where(eq(candidate.id, same.id)).run();
      this.#events.publish(projectId, 'candidate', same.id, jobId);
      return { row: this.get(same.id), merged: true };
    }
    const row = this.#db
      .insert(candidate)
      .values({ projectId, ...values, jobId })
      .returning()
      .get();
    this.#events.publish(projectId, 'candidate', row.id, jobId);
    return { row, merged: false };
  }

  list(projectId: number, state?: CandidateState): CandidateRow[] {
    const where = state === undefined ? eq(candidate.projectId, projectId) : and(eq(candidate.projectId, projectId), eq(candidate.state, state));
    return this.#db.select().from(candidate).where(where).orderBy(desc(candidate.relevance), desc(candidate.id)).all();
  }

  get(id: number): CandidateRow {
    const row = this.#db.select().from(candidate).where(eq(candidate.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`검색 후보 ${id} 가 없습니다.`);
    }
    return row;
  }

  dismiss(id: number): void {
    const row = this.#pending(id);
    this.#db.update(candidate).set({ state: 'DISMISSED' }).where(eq(candidate.id, id)).run();
    this.#events.publish(row.projectId, 'candidate', id);
  }

  /**
   * 「추가」: PDF 주소가 있으면 받아서 올리기와 같은 흐름(참고 문헌 + 분석 접수). 없거나 받지 못하면 링크만 넣고 이유를 남긴다.
   */
  async accept(id: number): Promise<AcceptResult> {
    const row = this.#pending(id);
    const meta = { title: row.title, authors: row.authors, year: row.year, venue: row.venue, url: row.url };
    let result: AcceptResult;
    if (row.pdfUrl === null || row.pdfUrl.trim() === '') {
      const reason = 'PDF 주소가 없어 링크만 넣었습니다.';
      result = { reference: this.#references.addLinkOnly(row.projectId, meta, reason), linkOnly: true, reason };
    } else {
      try {
        const got = await this.#deps.download(row.pdfUrl);
        const ref = this.#references.addPdf(row.projectId, got.fileName, got.bytes, 'SEARCH', meta);
        this.#deps.analyze(ref);
        result = { reference: ref, linkOnly: false, reason: null };
      } catch (e) {
        if (!(e instanceof DownloadError) && !(e instanceof InputError)) {
          log.warn(`후보 PDF 를 받다가 예상하지 못한 오류: ${(e as Error).message}`);
        }
        const reason = `PDF 를 받지 못해 링크만 넣었습니다: ${(e as Error).message}`;
        result = { reference: this.#references.addLinkOnly(row.projectId, meta, reason), linkOnly: true, reason };
      }
    }
    this.#db.update(candidate).set({ state: 'ADDED', referenceId: result.reference.id }).where(eq(candidate.id, id)).run();
    this.#events.publish(row.projectId, 'candidate', id);
    return result;
  }

  #pending(id: number): CandidateRow {
    const row = this.get(id);
    if (row.state !== 'PENDING') {
      throw new InputError(`이미 ${row.state === 'ADDED' ? '추가한' : '무시한'} 후보입니다.`);
    }
    return row;
  }
}

function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  return norm(a) !== '' && norm(a) === norm(b);
}

function sameTitle(a: string, b: string): boolean {
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return norm(a) !== '' && norm(a) === norm(b);
}
