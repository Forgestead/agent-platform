import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, desc, eq } from 'drizzle-orm';

import type { AddedBy, CandidateState } from '../api/research.ts';
import type { ResearchDb } from '../db/open.ts';
import { candidate, type CandidateRow, type ReferenceRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectService } from '../project/project-service.ts';
import { type Address, addressIn, lookupWork, parseAddress, type Work } from './address.ts';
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
  /** 링크만 넣은 이유(「PDF 를 받지 못해」 같은 머리말 없이 원인만). */
  readonly reason: string | null;
  /** PDF 는 받아 넣었지만 분석을 접수하지 못한 이유. */
  readonly analyzeError: string | null;
}

export interface CandidateDeps {
  readonly download: (url: string) => Promise<Downloaded>;
  /** PDF 를 받아 만든 참고 문헌의 분석을 접수한다. */
  readonly analyze: (ref: ReferenceRow, quiet?: boolean) => void;
  /** 주소(arXiv, DOI)의 서지 정보를 묻는다. 없으면 `lookupWork`(arXiv API, Crossref). */
  readonly lookup?: (address: Address) => Promise<Work>;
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
      this.#db
        .update(candidate)
        .set(jobId === null ? merged : { ...merged, seenJobId: jobId })
        .where(eq(candidate.id, same.id))
        .run();
      this.#events.publish(projectId, 'candidate', same.id, jobId);
      return { row: this.get(same.id), merged: true };
    }
    const row = this.#db
      .insert(candidate)
      .values({ projectId, ...values, jobId, seenJobId: jobId })
      .returning()
      .get();
    this.#events.publish(projectId, 'candidate', row.id, jobId);
    return { row, merged: false };
  }

  list(projectId: number, state?: CandidateState): CandidateRow[] {
    const where =
      state === undefined ? eq(candidate.projectId, projectId) : and(eq(candidate.projectId, projectId), eq(candidate.state, state));
    return this.#db.select().from(candidate).where(where).orderBy(desc(candidate.relevance), desc(candidate.id)).all();
  }

  get(id: number): CandidateRow {
    const row = this.#db.select().from(candidate).where(eq(candidate.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`검색 후보 ${id}가 없습니다.`);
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
   * 받기 전에 후보를 `ADDING` 으로 잡아(조건부 갱신) 동시에 두 번 누른 「추가」가 참고 문헌과 PDF 를 두 번 만들지 않게 한다.
   * 예상하지 못한 실패(폴더 없음 등)면 `PENDING` 으로 되돌린다.
   */
  accept(id: number): Promise<AcceptResult> {
    return this.#accept(id, (row) => this.#add(row));
  }

  /**
   * 「선행연구 찾기」의 자동 추가. 사람이 누르지 않으므로 실제로 있는 논문인지 먼저 확인한다: 주소(arXiv, DOI)의 서지 정보와
   * 제목이 맞거나, 주소로 묻지 못하면 PDF 라도 받아져야 넣는다. 확인하지 못하면 후보로 남기고 null 을 돌려준다.
   */
  async acceptVerified(id: number): Promise<ReferenceRow | null> {
    const row = this.#pending(id);
    const known = this.#inLibrary(row.projectId, row);
    if (known !== undefined) {
      this.#db.update(candidate).set({ state: 'ADDED', referenceId: known.id }).where(eq(candidate.id, id)).run();
      this.#events.publish(row.projectId, 'candidate', id);
      return known;
    }
    const address = addressIn(row.url);
    const work = address === null ? null : await (this.#deps.lookup ?? lookupWork)(address).catch(() => null);
    if (work !== null && !sameWork(work.title, row.title)) {
      log.warn(`후보 ${id}의 주소가 다른 논문을 가리켜 자동으로 넣지 않습니다: 「${row.title}」, 「${work.title}」`);
      return null;
    }
    // 서지 정보는 찾은 것을 쓴다. arXiv 에 올린 논문의 학회 이름은 검색이 적은 것이 더 자세하다
    const checked =
      work === null
        ? row
        : {
            ...row,
            title: work.title,
            authors: [...work.authors],
            year: work.year ?? row.year,
            venue: address?.kind === 'arxiv' ? (row.venue ?? work.venue) : (work.venue ?? row.venue),
            url: work.url,
            pdfUrl: address?.kind === 'arxiv' ? work.pdfUrl : (row.pdfUrl ?? work.pdfUrl),
          };
    try {
      const result = await this.#accept(id, () => this.#add(checked, 'SEARCH', { quiet: true, pdfOnly: work === null }));
      return result.reference;
    } catch (e) {
      if (e instanceof DownloadError || e instanceof InputError) {
        return null;
      }
      throw e;
    }
  }

  #inLibrary(projectId: number, work: { readonly url: string; readonly title: string }): ReferenceRow | undefined {
    return this.#references.list(projectId).find((r) => (r.url !== null && sameUrl(r.url, work.url)) || sameTitle(r.title, work.title));
  }

  async #accept(id: number, add: (row: CandidateRow) => Promise<AcceptResult>): Promise<AcceptResult> {
    const row = this.#claim(id);
    try {
      const result = await add(row);
      this.#db.update(candidate).set({ state: 'ADDED', referenceId: result.reference.id }).where(eq(candidate.id, id)).run();
      this.#events.publish(row.projectId, 'candidate', id);
      return result;
    } catch (e) {
      this.#db.update(candidate).set({ state: 'PENDING' }).where(eq(candidate.id, id)).run();
      this.#events.publish(row.projectId, 'candidate', id);
      throw e;
    }
  }

  /** 앞 실행이 「추가」 도중 끝나 `ADDING` 에 멈춘 후보를 대기로 되돌린다(기동 때). 되돌린 수. */
  releaseStale(): number {
    return this.#db.update(candidate).set({ state: 'PENDING' }).where(eq(candidate.state, 'ADDING')).returning({ id: candidate.id }).all()
      .length;
  }

  /**
   * 주소로 문헌 추가(arXiv, DOI): 찾은 서지 정보로 「추가」와 같은 흐름을 탄다(PDF 를 받아 분석, 못 받으면 링크만).
   * 서재에 같은 주소나 같은 제목이 있으면 거부한다.
   */
  async addWork(projectId: number, work: Work): Promise<AcceptResult> {
    this.#projects.requireFolder(projectId);
    const same = this.#inLibrary(projectId, work);
    if (same !== undefined) {
      throw new InputError(`이미 서재에 있습니다: ${same.title}`);
    }
    return this.#add({ projectId, ...work, authors: [...work.authors] }, 'USER');
  }

  /** 사람이 적은 주소(arXiv 번호, DOI)로 문헌을 더한다. 주소를 읽지 못하거나 찾지 못하면 이유를 담아 던진다. */
  async addByAddress(projectId: number, given: string): Promise<AcceptResult> {
    this.#projects.requireFolder(projectId);
    const work = await (this.#deps.lookup ?? lookupWork)(parseAddress(given));
    return this.addWork(projectId, work);
  }

  async #add(
    row: Pick<CandidateRow, 'projectId' | 'title' | 'authors' | 'year' | 'venue' | 'url' | 'pdfUrl'> & { readonly summary?: string },
    addedBy: AddedBy = 'SEARCH',
    /** `pdfOnly`: PDF 를 받지 못하면 링크로 넣지 않고 던진다. `quiet`: 분석이 끝난 것을 알리지 않는다. */
    { quiet = false, pdfOnly = false } = {},
  ): Promise<AcceptResult> {
    const meta = {
      title: row.title,
      authors: [...row.authors],
      year: row.year,
      venue: row.venue,
      url: row.url,
      summary: row.summary ?? null,
    };
    if (row.pdfUrl === null || row.pdfUrl.trim() === '') {
      const reason = 'PDF 주소가 없습니다.';
      if (pdfOnly) {
        throw new DownloadError(reason);
      }
      return {
        reference: this.#references.addLinkOnly(row.projectId, meta, 'PDF 주소가 없어 링크만 넣었습니다.', addedBy),
        linkOnly: true,
        reason,
        analyzeError: null,
      };
    }
    let ref: ReferenceRow;
    try {
      const got = await this.#deps.download(row.pdfUrl);
      ref = this.#references.addPdf(row.projectId, got.fileName, got.bytes, addedBy, meta);
    } catch (e) {
      if (!(e instanceof DownloadError) && !(e instanceof InputError)) {
        log.warn(`후보 PDF를 받다가 예상하지 못한 오류: ${(e as Error).message}`);
      }
      if (pdfOnly) {
        throw e;
      }
      const reason = (e as Error).message;
      return {
        reference: this.#references.addLinkOnly(row.projectId, meta, `PDF를 받지 못해 링크만 넣었습니다: ${reason}`, addedBy),
        linkOnly: true,
        reason,
        analyzeError: null,
      };
    }
    // PDF 는 이미 서재에 있다: 분석 접수가 실패해도 링크만 참고 문헌을 더 넣지 않고, 서재의 「다시 분석」으로 잇게 알린다
    try {
      this.#deps.analyze(ref, quiet);
      return { reference: ref, linkOnly: false, reason: null, analyzeError: null };
    } catch (e) {
      log.warn(`후보에서 받은 PDF의 분석을 요청하지 못했습니다(참고 문헌 ${ref.id}): ${(e as Error).message}`);
      return { reference: ref, linkOnly: false, reason: null, analyzeError: (e as Error).message };
    }
  }

  /** `PENDING` 인 후보만 `ADDING` 으로 잡는다(조건부 갱신이라 동시에 둘이 잡지 못한다). */
  #claim(id: number): CandidateRow {
    const row = this.#pending(id);
    const claimed = this.#db
      .update(candidate)
      .set({ state: 'ADDING' })
      .where(and(eq(candidate.id, id), eq(candidate.state, 'PENDING')))
      .returning({ id: candidate.id })
      .all();
    if (claimed.length === 0) {
      this.#pending(id);
      throw new InputError('추가하는 중인 후보입니다.');
    }
    this.#events.publish(row.projectId, 'candidate', id);
    return row;
  }

  #pending(id: number): CandidateRow {
    const row = this.get(id);
    if (row.state === 'ADDING') {
      throw new InputError('추가하는 중인 후보입니다.');
    }
    if (row.state !== 'PENDING') {
      throw new InputError(`이미 ${row.state === 'ADDED' ? '추가한' : '무시한'} 후보입니다.`);
    }
    return row;
  }
}

function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) =>
    u
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .replace(/\/+$/, '');
  return norm(a) !== '' && norm(a) === norm(b);
}

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** 부제를 뺀 제목도 같은 논문으로 본다. 짧은 제목은 우연히 들 수 있어 그대로 같아야 한다. */
const MIN_PARTIAL_TITLE = 15;
function sameWork(a: string, b: string): boolean {
  const [short, long] = [norm(a), norm(b)].sort((x, y) => x.length - y.length) as [string, string];
  return short === long || (short.length >= MIN_PARTIAL_TITLE && long.startsWith(short));
}

function sameTitle(a: string, b: string): boolean {
  return norm(a) !== '' && norm(a) === norm(b);
}
