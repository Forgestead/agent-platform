import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { realPath, sameFile } from '@forgestead/agent-core/platform/real-path.ts';
import { and, desc, eq, sql } from 'drizzle-orm';

import { type ClaimCheck, type CompareAxis, DEFAULT_ALLOWED_DOMAINS, type Positioning, type Stage, STAGES } from '../api/research.ts';
import type { ProjectView } from '../api/views.ts';
import type { ResearchDb } from '../db/open.ts';
import { project, type ProjectRow } from '../db/schema.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { cleanShellReadPaths } from '../jobs/shell-reads.ts';
import { excludeReferences } from '../reference/git-exclude.ts';
import { extractQuestion, RESEARCH_MD } from './research-md.ts';
import { riskyFolderReason } from './risky-folder.ts';
import { writeInside } from './safe-write.ts';

/** 목록과 화면에 내보내는 프로젝트(API 모양). */
export type { ProjectView };

const DOMAIN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** 프로젝트(연구 폴더) 등록과 프로젝트 칸 고치기. */
export class ProjectService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;

  constructor(db: ResearchDb, events: RecordEvents) {
    this.#db = db;
    this.#events = events;
  }

  /**
   * 폴더를 등록한다. 있는 디렉터리여야 하고, 실제 경로(링크를 푼 것)로 저장한다. 같은 폴더는 두 번 등록하지 않는다.
   * 이름을 비우면 폴더 이름. `create` 면 없는 폴더를 만든다(위 폴더는 있어야 한다).
   */
  register(path: string, name?: string | null, create = false): ProjectRow {
    const root = create ? this.#created(path) : this.#registrable(path);
    const title = (name ?? '').trim() || basename(root) || root;
    const row = this.#db.insert(project).values({ name: title, root }).returning().get();
    excludeReferences(root);
    this.refreshQuestion(row.id);
    this.#events.publish(row.id, 'project', row.id);
    return this.get(row.id);
  }

  /** 등록할 수 없는 폴더면 그 이유, 괜찮으면 null. */
  registerProblem(path: string): string | null {
    try {
      this.#registrable(path);
      return null;
    } catch (e) {
      if (e instanceof InputError) {
        return e.message;
      }
      throw e;
    }
  }

  /** 폴더 선택 창을 열 자리: 마지막에 등록한 프로젝트의 위 폴더. 없으면 null(OS 가 정한다). */
  pickStart(): string | null {
    const last = this.#db.select().from(project).orderBy(desc(project.id)).limit(1).get();
    const parent = last === undefined ? null : dirname(last.root);
    return parent !== null && existsSync(parent) ? parent : null;
  }

  /** 없는 폴더면 만들고, 등록할 수 없는 자리면 도로 지운다. */
  #created(path: string): string {
    const given = expandHome(path.trim());
    if (!isAbsolute(given) || existsSync(given)) {
      return this.#registrable(path);
    }
    if (!isFolder(dirname(given))) {
      throw new InputError(`위 폴더가 없습니다: ${dirname(given)}`);
    }
    mkdirSync(given);
    try {
      return this.#registrable(path);
    } catch (e) {
      rmdirSync(given);
      throw e;
    }
  }

  /** 등록할 수 있는 폴더인지 보고 실제 경로를 돌려준다. 아니면 {@link InputError}. */
  #registrable(path: string): string {
    const given = expandHome(path.trim());
    if (given === '') {
      throw new InputError('폴더 경로를 넣어 주세요.');
    }
    if (!isAbsolute(given)) {
      throw new InputError(`절대 경로로 넣어 주세요: ${given}`);
    }
    if (!existsSync(given)) {
      throw new InputError(`폴더가 없습니다: ${given}`);
    }
    if (!statSync(given).isDirectory()) {
      throw new InputError(`폴더가 아닙니다: ${given}`);
    }
    const root = realPath(given);
    const risky = riskyFolderReason(root);
    if (risky !== null) {
      throw new InputError(risky);
    }
    for (const p of this.#db.select().from(project).all()) {
      if (p.root === root || (existsSync(p.root) && sameFile(p.root, root))) {
        throw new InputError(`이미 등록한 폴더입니다: 「${p.name}」(${p.root})`);
      }
    }
    return root;
  }

  list(): ProjectView[] {
    return this.#db
      .select()
      .from(project)
      .orderBy(project.id)
      .all()
      .map((p) => this.view(p));
  }

  get(id: number): ProjectRow {
    const row = this.#db.select().from(project).where(eq(project.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`프로젝트 ${id}가 없습니다.`);
    }
    return row;
  }

  /** 폴더가 있는 프로젝트. 작업을 접수하거나 파일을 다룰 때 쓴다. */
  requireFolder(id: number): ProjectRow {
    const row = this.get(id);
    if (!isFolder(row.root)) {
      throw new InputError(`프로젝트 폴더가 없습니다: ${row.root}`);
    }
    return row;
  }

  view(row: ProjectRow): ProjectView {
    return {
      id: row.id,
      name: row.name,
      root: row.root,
      stage: row.stage,
      question: row.question,
      positioning: row.positioning,
      missing: !isFolder(row.root),
      closed: row.closed === null ? null : { as: row.closed.as, note: row.closed.note, at: row.closed.at },
      allowedDomains: row.allowedDomains ?? DEFAULT_ALLOWED_DOMAINS,
      shellReadPaths: row.shellReadPaths ?? [],
      createdAt: row.createdAt.getTime(),
    };
  }

  /** 바꿀 수 있는(닫지 않은) 연구인지 본다. */
  requireOpen(id: number): void {
    if (this.get(id).closed !== null) {
      throw new ConflictError('닫은 연구라 바꿀 수 없습니다. 현황에서 「다시 열기」를 누른 뒤 하세요.');
    }
  }

  isClosed(id: number): boolean {
    return this.get(id).closed !== null;
  }

  setClosed(id: number, closed: ProjectRow['closed']): void {
    this.get(id);
    this.#db.update(project).set({ closed }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'project', id);
  }

  /** 등록만 지운다(폴더와 그 안의 파일은 그대로 둔다). */
  remove(id: number): void {
    this.get(id);
    this.#db.delete(project).where(eq(project.id, id)).run();
    this.#events.publish(id, 'project', id);
  }

  rename(id: number, name: string): void {
    const title = name.trim();
    if (title === '') {
      throw new InputError('이름을 넣어 주세요.');
    }
    this.get(id);
    this.#db.update(project).set({ name: title }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'project', id);
  }

  setStage(id: number, stage: Stage, jobId: number | null = null): void {
    if (!STAGES.includes(stage)) {
      throw new InputError(`모르는 단계입니다: ${stage}`);
    }
    this.get(id);
    this.#db.update(project).set({ stage }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'stage', id, jobId);
  }

  setPositioning(id: number, positioning: Positioning, jobId: number | null = null): void {
    this.get(id);
    this.#db.update(project).set({ positioning }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'positioning', id, jobId);
  }

  setClaimCheck(id: number, claimCheck: ClaimCheck, jobId: number | null = null): void {
    this.get(id);
    this.#db.update(project).set({ claimCheck }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'claim-check', id, jobId);
  }

  /** 비교표의 열. 새로 정하면 앞 비교의 칸은 이름이 같은 것만 남아 보인다. */
  setCompareAxes(id: number, compareAxes: readonly CompareAxis[], jobId: number | null = null): void {
    this.get(id);
    this.#db
      .update(project)
      .set({ compareAxes: [...compareAxes] })
      .where(eq(project.id, id))
      .run();
    this.#events.publish(id, 'positioning', id, jobId);
  }

  setChatSession(id: number, sessionId: string | null): void {
    this.#db.update(project).set({ chatSessionId: sessionId }).where(eq(project.id, id)).run();
  }

  /** 「새 대화」: 세션을 비우고 세대를 하나 늘린다(도는 대화가 끝나도 그 세션을 저장하지 않게). */
  resetChat(id: number): void {
    this.get(id);
    this.#db
      .update(project)
      .set({ chatSessionId: null, chatEpoch: sql`${project.chatEpoch} + 1` })
      .where(eq(project.id, id))
      .run();
  }

  /**
   * 대화 세션을 세대가 `epoch`(대화를 시작할 때의 세대)일 때만 바꾼다. 대화가 도는 사이 「새 대화」를 눌렀으면 세대가
   * 달라 바꾸지 않는다. 세션 값이 아니라 세대로 보므로 시작 세션이 null 이어도 가려낸다.
   *
   * @returns 바꿨으면 true
   */
  replaceChatSession(id: number, epoch: number, sessionId: string): boolean {
    const changed = this.#db
      .update(project)
      .set({ chatSessionId: sessionId })
      .where(and(eq(project.id, id), eq(project.chatEpoch, epoch)))
      .returning({ id: project.id })
      .all();
    return changed.length > 0;
  }

  /** `EXP_RUN` 샌드박스의 허용 도메인. 빈 목록이면 네트워크를 모두 막는다. */
  setAllowedDomains(id: number, domains: readonly string[]): string[] {
    const clean = [...new Set(domains.map((d) => d.trim().toLowerCase()).filter((d) => d !== ''))];
    const bad = clean.filter((d) => !DOMAIN.test(d));
    if (bad.length > 0) {
      throw new InputError(`도메인 이름이 아닙니다: ${bad.join(', ')}`);
    }
    this.get(id);
    this.#db.update(project).set({ allowedDomains: clean }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'project', id);
    return clean;
  }

  /**
   * 샌드박스 셸(대화의 「실행」, 실험 실행)이 더 읽을 홈 경로. 홈 아래 `~/…` 꼴만, 홈의 비밀 자리와 겹치면 거부한다
   * (`cleanShellReadPaths`). 빈 목록이면 기본 도구 자리만 열린다.
   */
  setShellReadPaths(id: number, paths: readonly string[]): string[] {
    const clean = cleanShellReadPaths(paths);
    this.get(id);
    this.#db.update(project).set({ shellReadPaths: clean }).where(eq(project.id, id)).run();
    this.#events.publish(id, 'project', id);
    return clean;
  }

  readResearchMd(id: number): { readonly exists: boolean; readonly text: string } {
    const file = join(this.requireFolder(id).root, RESEARCH_MD);
    return existsSync(file) ? { exists: true, text: readFileSync(file, 'utf8') } : { exists: false, text: '' };
  }

  /** 사람이 화면에서 고친 RESEARCH.md 를 쓴다. 질문 한 줄을 다시 뽑는다. */
  writeResearchMd(id: number, text: string): void {
    writeInside(this.requireFolder(id).root, RESEARCH_MD, text.endsWith('\n') ? text : `${text}\n`);
    this.refreshQuestion(id);
    this.#events.publish(id, 'research-md', id);
  }

  /** RESEARCH.md 에서 「연구 질문」 한 줄을 다시 뽑는다(Claude 가 파일을 고친 작업 뒤에도 부른다). */
  refreshQuestion(id: number): void {
    const row = this.get(id);
    const file = join(row.root, RESEARCH_MD);
    const question = existsSync(file) ? extractQuestion(readFileSync(file, 'utf8')) : null;
    if (question !== row.question) {
      this.#db.update(project).set({ question }).where(eq(project.id, id)).run();
      this.#events.publish(id, 'research-md', id);
    }
  }
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function expandHome(path: string): string {
  if (path === '~') {
    return homedir();
  }
  return path.startsWith('~/') ? join(homedir(), path.slice(2)) : path;
}
