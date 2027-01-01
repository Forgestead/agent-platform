import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, asc, eq } from 'drizzle-orm';

import { cleanComment, COMMENT_MAX_CHARS, commentLength } from '../api/limits.ts';
import type { MaterialNotes } from '../api/stage-data.ts';
import type { AssetView, BriefView } from '../api/types.ts';
import type { VideoDatabase } from '../db/open.ts';
import { asset, type AssetRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectService } from '../project/project-service.ts';
import { checkBrief, checkBriefText, checkMaterial, extensionOf } from '../upload/check.ts';
import { cleanFileName, uniqueFileName } from '../upload/file-names.ts';
import { pdfPageCount } from '../upload/pdf-pages.ts';
import { extractPptx, pptxMarkdown } from '../upload/pptx.ts';

export interface AssetDeps {
  readonly db: VideoDatabase['db'];
  readonly projects: ProjectService;
  readonly records: RecordEvents;
  /** 자료 분석 작업 접수(core `JobQueue.submit`). */
  readonly submit: (kind: 'MATERIAL', scope: string, title: string, input: { assetId: number }) => Job;
  readonly abortJob: (id: number) => boolean;
}

/** Claude 가 분석 기록을 남기지 않고 끝난 자료 분석의 실패 이유. */
export const NO_NOTES_MESSAGE = 'Claude가 save_material_notes로 분석을 남기지 않고 끝났습니다.';

/**
 * 자료(`materials/`: PDF·PPTX·이미지)와 설명(`briefs/`: TXT·MD). 설계 6.1, 6.4.
 * 자료를 올리면 자료마다 자료 분석(`MATERIAL`) 작업을 하나 접수한다. PPTX 는 슬라이드 글을 뽑아 `<파일>.pptx.md` 로 함께 둔다.
 */
export class AssetService {
  constructor(private readonly deps: AssetDeps) {}

  /** `groupId` 를 주면 그 묶음의 자료로 넣는다. */
  addMaterial(projectId: number, name: string, bytes: Uint8Array, groupId: number | null = null): AssetRow {
    const dir = this.folder(projectId, 'materials');
    const check = checkMaterial(name, bytes);
    // PPTX 는 저장하기 전에 글을 뽑아 본다 — 깨진 파일은 남기지 않는다
    const slides = check.type === 'pptx' ? extractPptx(bytes) : null;
    const file = uniqueFileName(dir, cleanFileName(name), slides === null ? [] : ['.md']);
    writeFileSync(join(dir, file), bytes);
    let extractedFile: string | null = null;
    if (slides !== null) {
      extractedFile = `materials/${file}.md`;
      writeFileSync(join(dir, `${file}.md`), pptxMarkdown(file, slides), 'utf8');
    }
    const pages = slides !== null ? slides.slides.length : check.type === 'pdf' ? pdfPageCount(bytes) : null;
    const row = this.deps.db
      .insert(asset)
      .values({ projectId, kind: 'MATERIAL', file, mime: check.mime, pages, extractedFile, status: 'NEW', groupId })
      .returning()
      .get();
    return this.analyze(row);
  }

  /** 설명 파일 올리기(.txt·.md, UTF-8). */
  addBrief(projectId: number, name: string, bytes: Uint8Array, groupId: number | null = null): AssetRow {
    const text = checkBrief(name, bytes);
    return this.saveBrief(projectId, cleanFileName(name), text, groupId);
  }

  /** 화면 편집기에서 새 설명을 쓴다. 확장자가 없으면 `.md`. */
  writeBrief(projectId: number, name: string, text: string): AssetRow {
    let file = cleanFileName(name.trim() === '' ? '설명.md' : name);
    const ext = extensionOf(file);
    if (ext !== '.md' && ext !== '.txt') {
      file = `${file}.md`;
    }
    return this.saveBrief(projectId, file, checkBriefText(text));
  }

  /** 설명 글 고치기(같은 파일에 쓴다). */
  updateBrief(id: number, text: string): AssetRow {
    const row = this.get(id);
    if (row.kind !== 'BRIEF') {
      throw new InputError('설명만 수정할 수 있습니다.');
    }
    const clean = checkBriefText(text);
    writeFileSync(this.pathOf(row), clean, 'utf8');
    this.deps.records.publish({ projectId: row.projectId, what: 'asset', id: row.id });
    return row;
  }

  /**
   * 자료나 설명에 사람이 붙이는 짧은 코멘트(예: 「3장 그래프를 꼭 써 줘」, 「참고만」). 비우면 지운다.
   * 프롬프트의 한 줄이라 줄바꿈과 이어진 공백은 한 칸으로 모은다. 다시 분석하지 않는다(다음 실행부터 실린다).
   */
  setComment(id: number, text: string): AssetRow {
    const row = this.get(id);
    const clean = cleanComment(text);
    if (commentLength(clean) > COMMENT_MAX_CHARS) {
      throw new InputError(`코멘트는 ${COMMENT_MAX_CHARS}자까지입니다.`);
    }
    const updated = this.deps.db
      .update(asset)
      .set({ comment: clean === '' ? null : clean })
      .where(eq(asset.id, id))
      .returning()
      .get();
    this.publish(id, row.projectId);
    return updated;
  }

  get(id: number): AssetRow {
    const row = this.deps.db.select().from(asset).where(eq(asset.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`자료를 찾을 수 없습니다(#${id}).`);
    }
    return row;
  }

  list(projectId: number, kind?: 'MATERIAL' | 'BRIEF'): AssetRow[] {
    const where = kind === undefined ? eq(asset.projectId, projectId) : and(eq(asset.projectId, projectId), eq(asset.kind, kind));
    return this.deps.db.select().from(asset).where(where).orderBy(asc(asset.id)).all();
  }

  /** 영상 하나의 바탕 자료: 그 영상의 묶음에 넣은 것과, 묶음 없이 올려 모든 영상이 함께 쓰는 것. */
  listFor(projectId: number, groupId: number | null, kind: 'MATERIAL' | 'BRIEF'): AssetRow[] {
    return this.list(projectId, kind).filter((a) => a.groupId === null || a.groupId === groupId);
  }

  view(row: AssetRow): AssetView {
    const path = this.pathOf(row);
    return {
      id: row.id,
      projectId: row.projectId,
      kind: row.kind,
      file: row.file,
      path: relativePath(row),
      mime: row.mime,
      pages: row.pages,
      extractedFile: row.extractedFile,
      status: row.status,
      analysis: row.analysis,
      comment: row.comment,
      error: row.error,
      jobId: row.jobId,
      size: existsSync(path) ? statSync(path).size : null,
      groupId: row.groupId,
      createdAt: row.createdAt.getTime(),
    };
  }

  /** 설명의 글(편집기). */
  brief(id: number): BriefView {
    const row = this.get(id);
    if (row.kind !== 'BRIEF') {
      throw new InputError('설명이 아닙니다.');
    }
    return { ...this.view(row), text: this.briefText(row) };
  }

  briefText(row: AssetRow): string {
    try {
      return readFileSync(this.pathOf(row), 'utf8');
    } catch (e) {
      log.warn(`설명 파일을 불러오지 못했습니다(${row.file}): ${(e as Error).message}`);
      return '';
    }
  }

  /** 다시 분석: 실패했거나 끝난 자료를 다시 접수한다. 분석 중이면 거부한다. */
  retry(id: number): AssetRow {
    const row = this.get(id);
    if (row.kind !== 'MATERIAL') {
      throw new InputError('설명은 분석하지 않습니다.');
    }
    if (row.status === 'NEW' || row.status === 'ANALYZING') {
      throw new InputError(`이미 분석을 기다리거나 분석하는 중입니다(${row.file}).`);
    }
    return this.analyze(row);
  }

  remove(id: number): void {
    const row = this.get(id);
    if (row.jobId !== null && (row.status === 'NEW' || row.status === 'ANALYZING')) {
      this.deps.abortJob(row.jobId);
    }
    const dir = this.deps.projects.dirOf(row.projectId);
    for (const rel of [relativePath(row), row.extractedFile]) {
      if (rel !== null) {
        rmSync(join(dir, rel), { force: true });
      }
    }
    this.deps.db.delete(asset).where(eq(asset.id, id)).run();
    this.deps.records.publish({ projectId: row.projectId, what: 'asset', id });
  }

  /** 자료 분석 작업이 시작됐다. */
  markAnalyzing(id: number, jobId: number): void {
    this.deps.db.update(asset).set({ status: 'ANALYZING', jobId, error: null }).where(eq(asset.id, id)).run();
    this.publish(id);
  }

  /** `save_material_notes`: 분석을 저장한다(상태는 작업이 끝날 때 DONE). */
  saveNotes(id: number, notes: MaterialNotes): void {
    this.deps.db.update(asset).set({ analysis: notes }).where(eq(asset.id, id)).run();
    this.publish(id);
  }

  /**
   * 자료 분석 작업이 끝났다(어떻게 끝났든). 이 작업이 분석을 남겼으면 DONE, 아니면 FAILED(이유).
   * 줄에서 중단돼 처리기가 돌지 않은 작업, 재시작으로 끊긴 작업도 여기서 맞춘다.
   */
  finishFromJob(job: Job): void {
    const input = job.input as { assetId?: unknown } | null;
    const id = typeof input?.assetId === 'number' ? input.assetId : null;
    const row = id === null ? undefined : this.deps.db.select().from(asset).where(eq(asset.id, id)).get();
    if (row === undefined || row.jobId !== job.id) {
      return; // 지운 자료, 또는 더 새 분석이 접수됨
    }
    if (job.status === 'DONE' && row.analysis !== null && row.status !== 'DONE') {
      this.deps.db.update(asset).set({ status: 'DONE', error: null }).where(eq(asset.id, row.id)).run();
    } else if (job.status === 'FAILED' || job.status === 'ABORTED' || (job.status === 'DONE' && row.analysis === null)) {
      const error = job.status === 'ABORTED' ? '분석을 중단했습니다.' : (job.error ?? NO_NOTES_MESSAGE);
      this.deps.db.update(asset).set({ status: 'FAILED', error }).where(eq(asset.id, row.id)).run();
    } else {
      return;
    }
    this.publish(row.id);
  }

  pathOf(row: AssetRow): string {
    return join(this.deps.projects.dirOf(row.projectId), relativePath(row));
  }

  private analyze(row: AssetRow): AssetRow {
    // 새 분석은 앞 분석을 지운다 — 작업이 끝날 때 「이 작업이 남겼는가」로 DONE 을 정한다
    this.deps.db.update(asset).set({ status: 'NEW', analysis: null, error: null }).where(eq(asset.id, row.id)).run();
    const job = this.deps.submit('MATERIAL', String(row.projectId), `자료 분석: ${row.file}`, { assetId: row.id });
    const updated = this.deps.db.update(asset).set({ jobId: job.id }).where(eq(asset.id, row.id)).returning().get();
    this.publish(row.id, row.projectId);
    return updated;
  }

  private saveBrief(projectId: number, file: string, text: string, groupId: number | null = null): AssetRow {
    const dir = this.folder(projectId, 'briefs');
    const unique = uniqueFileName(dir, file);
    writeFileSync(join(dir, unique), text, 'utf8');
    const mime = extensionOf(unique) === '.md' ? 'text/markdown' : 'text/plain';
    const row = this.deps.db
      .insert(asset)
      .values({ projectId, kind: 'BRIEF', file: unique, mime, status: 'DONE', groupId })
      .returning()
      .get();
    this.publish(row.id, projectId);
    return row;
  }

  /** 폴더가 지워졌으면 다시 만든다. */
  private folder(projectId: number, sub: 'materials' | 'briefs'): string {
    const dir = join(this.deps.projects.dirOf(projectId), sub);
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  private publish(id: number, projectId?: number): void {
    const pid = projectId ?? this.get(id).projectId;
    this.deps.records.publish({ projectId: pid, what: 'asset', id });
  }
}

function relativePath(row: AssetRow): string {
  return `${row.kind === 'MATERIAL' ? 'materials' : 'briefs'}/${row.file}`;
}
