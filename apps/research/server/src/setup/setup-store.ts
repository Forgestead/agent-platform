import { existsSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { eq } from 'drizzle-orm';

import {
  BRIEF_KEYS,
  BRIEF_MAX,
  CLAIM_MAX,
  CLAIM_MIN,
  type ClaimProposal,
  type DirectionDraft,
  type SetupBrief,
  type SetupReview,
  type SetupStep,
} from '../api/setup.ts';
import type { ResearchDb } from '../db/open.ts';
import { researchSetup, type ResearchSetupRow } from '../db/schema.ts';
import { ConflictError, NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { relativeInside } from '../project/paths.ts';
import type { ProjectService } from '../project/project-service.ts';

/** 기록 도구를 부르지 않고 끝난 작업의 이유. */
export const NO_SETUP_RECORD = '결과를 남기지 않고 끝났습니다. 다시 시도해 주세요.';

export function stepOf(row: ResearchSetupRow): SetupStep {
  if (row.doneAt !== null) {
    return 'DONE';
  }
  return row.brief === null ? 'BRIEF' : row.claim === null ? 'CLAIM' : 'DOCS';
}

/** 사람이 고르거나 확인할 차례인가(작업이 끝나 결과나 실패 이유가 있다). */
export function setupWaiting(row: ResearchSetupRow): boolean {
  const step = stepOf(row);
  return row.error !== null || (step === 'CLAIM' && row.proposal !== null) || (step === 'DOCS' && row.draft !== null);
}

/** 지금 단계의 후보나 초안에 대한 검토. 주장을 고른 뒤에는 후보의 검토를 보이지 않는다. */
export function currentReview(row: ResearchSetupRow): SetupReview | null {
  const step = stepOf(row);
  const has = step === 'CLAIM' ? row.proposal !== null : step === 'DOCS' && row.draft !== null;
  return has && row.review !== null && row.review.of === row.recordedJobId ? row.review : null;
}

/**
 * 「새 연구 시작하기」의 기록. 단계는 채워진 칸으로 정한다({@link stepOf}). 주장은 사람의 요청({@link choose})만 정하고,
 * 주장이 없으면 기준 문서 초안을 받지 않는다.
 */
export class SetupStore {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #projects: ProjectService;

  constructor(db: ResearchDb, events: RecordEvents, projects: ProjectService) {
    this.#db = db;
    this.#events = events;
    this.#projects = projects;
  }

  find(projectId: number): ResearchSetupRow | null {
    return this.#db.select().from(researchSetup).where(eq(researchSetup.projectId, projectId)).get() ?? null;
  }

  get(projectId: number): ResearchSetupRow {
    const row = this.find(projectId);
    if (row === null) {
      throw new NotFoundError('이 프로젝트는 「새 연구 시작하기」를 진행하고 있지 않습니다.');
    }
    return row;
  }

  start(projectId: number): ResearchSetupRow {
    const { root } = this.#projects.requireFolder(projectId);
    if (existsSync(join(root, 'governance', 'charter.md'))) {
      throw new ConflictError('이 폴더에는 이미 기준 문서(governance/)가 있습니다. 「현황」에서 자동 진행을 시작할 수 있습니다.');
    }
    if (this.find(projectId) === null) {
      this.#db.insert(researchSetup).values({ projectId }).run();
      this.#events.publish(projectId, 'setup');
    }
    return this.get(projectId);
  }

  remove(projectId: number): void {
    if (stepOf(this.get(projectId)) === 'DONE') {
      throw new ConflictError('이미 기준 문서를 만들었습니다.');
    }
    this.#db.delete(researchSetup).where(eq(researchSetup.projectId, projectId)).run();
    this.#events.publish(projectId, 'setup');
  }

  /** 출발점을 적는다. 다시 적으면 후보, 주장, 초안을 비운다. */
  setBrief(projectId: number, input: Partial<Record<keyof SetupBrief, string>>): ResearchSetupRow {
    this.#open(projectId);
    const brief = Object.fromEntries(BRIEF_KEYS.map((k) => [k, (input[k] ?? '').trim()])) as unknown as SetupBrief;
    if (brief.topic === '') {
      throw new InputError('연구 주제를 입력해 주세요.');
    }
    if (BRIEF_KEYS.some((k) => brief[k].length > BRIEF_MAX)) {
      throw new InputError(`칸마다 ${BRIEF_MAX}자까지 쓸 수 있습니다.`);
    }
    return this.#update(projectId, { brief, proposal: null, claim: null, draft: null, review: null, sessionId: null, error: null });
  }

  /** 연구자가 주장을 고른다. */
  choose(projectId: number, claim: string): ResearchSetupRow {
    const row = this.#open(projectId);
    if (row.proposal === null) {
      throw new ConflictError('주장 후보가 나온 뒤에 선택할 수 있습니다.');
    }
    const text = claim.replace(/\s+/g, ' ').trim();
    if (text.length < CLAIM_MIN || text.length > CLAIM_MAX) {
      throw new InputError(`주장은 ${CLAIM_MIN}자에서 ${CLAIM_MAX}자 사이의 한 문장으로 적어 주세요.`);
    }
    return this.#update(projectId, { claim: text, draft: null, review: null, error: null });
  }

  /** 주장을 다시 고른다. */
  unchoose(projectId: number): ResearchSetupRow {
    this.#open(projectId);
    return this.#update(projectId, { claim: null, draft: null, review: null, error: null });
  }

  /** Claude 의 후보 기록(`propose_claims`). */
  saveProposal(projectId: number, proposal: ClaimProposal, jobId: number | null): void {
    const row = this.#open(projectId);
    if (row.brief === null || row.claim !== null) {
      throw new InputError('지금은 주장 후보를 받는 단계가 아닙니다.');
    }
    if (proposal.recommended >= proposal.candidates.length) {
      throw new InputError(`recommended 는 0에서 ${proposal.candidates.length - 1} 사이여야 합니다.`);
    }
    const { root } = this.#projects.requireFolder(projectId);
    for (const e of proposal.candidates.flatMap((c) => c.evidence).filter((x) => x.kind === 'MEASURED')) {
      this.#file(root, e.source, `MEASURED 증거 「${e.text}」의 source`);
    }
    this.#update(projectId, { proposal, recordedJobId: jobId, error: null }, jobId);
  }

  /** Claude 의 기준 문서 초안 기록(`save_direction`). 고른 주장은 받지 않는다(서버의 것을 쓴다). */
  saveDraft(projectId: number, draft: DirectionDraft, jobId: number | null): void {
    const row = this.#open(projectId);
    if (row.claim === null) {
      throw new InputError('연구자가 아직 주장을 고르지 않았습니다.');
    }
    const { root } = this.#projects.requireFolder(projectId);
    const count = draft.subclaims.length;
    const bad = [
      ...draft.evidence.flatMap((e) => e.claims),
      ...draft.scope.flatMap((s) => s.claims),
      ...draft.criteria.map((c) => c.claim),
    ];
    if (bad.some((n) => n < 1 || n > count)) {
      throw new InputError(`하위 주장 번호는 1에서 ${count} 사이여야 합니다.`);
    }
    for (let n = 1; n <= count; n++) {
      if (!draft.criteria.some((c) => c.claim === n)) {
        throw new InputError(`하위 주장 ${n}의 판정 기준이 없습니다. criteria 에 하나 이상 넣으세요.`);
      }
    }
    for (const s of draft.scope) {
      if (s.class !== '후속' && s.claims.length === 0) {
        throw new InputError(`범위 「${s.title}」는 ${s.class}인데 잇는 하위 주장이 없습니다. 잇지 못하면 후속으로 두세요.`);
      }
    }
    const evidence = draft.evidence.map((e) => {
      if (e.kind === '실측' && e.files.length === 0) {
        throw new InputError(`실측 증거 「${e.title}」에 근거 파일이 없습니다. 파일을 적거나 설계값으로 바꾸세요.`);
      }
      return { ...e, files: e.files.map((f) => this.#file(root, f, `증거 「${e.title}」의 파일`)) };
    });
    const clean = {
      ...draft,
      evidence,
      resultPaths: draft.resultPaths.map((p) => cleanPrefix(root, p)),
      paperPaths: draft.paperPaths.map((p) => cleanPrefix(root, p)),
    };
    this.#update(projectId, { draft: clean, recordedJobId: jobId, error: null }, jobId);
  }

  /** 반대 검토를 적는다. 사람이 볼 차례의 시각(`updatedAt`)은 바꾸지 않는다(다시 알리지 않는다). */
  setReview(projectId: number, review: SetupReview): void {
    this.#db.update(researchSetup).set({ review }).where(eq(researchSetup.projectId, projectId)).run();
    this.#events.publish(projectId, 'setup');
  }

  setSession(projectId: number, sessionId: string): void {
    this.#db.update(researchSetup).set({ sessionId }).where(eq(researchSetup.projectId, projectId)).run();
  }

  /** 작업이 끝난 뒤 실패 이유를 맞춘다. 기록을 남긴 작업은 그 뒤에 실패해도 결과를 쓴다. */
  closeJob(projectId: number, jobId: number, reason: string | null): void {
    const row = this.find(projectId);
    if (row !== null && row.doneAt === null && row.recordedJobId !== jobId) {
      this.#update(projectId, { error: reason ?? NO_SETUP_RECORD }, jobId);
    }
  }

  clearError(projectId: number): void {
    this.#update(projectId, { error: null });
  }

  finish(projectId: number): void {
    this.#update(projectId, { doneAt: new Date(), error: null });
  }

  /** 아직 끝나지 않은 진행. */
  #open(projectId: number): ResearchSetupRow {
    const row = this.get(projectId);
    if (row.doneAt !== null) {
      throw new ConflictError('이미 기준 문서를 만들었습니다. 바꾸려면 「대화」에서 요청하세요.');
    }
    return row;
  }

  #update(projectId: number, patch: Partial<Omit<ResearchSetupRow, 'projectId'>>, jobId: number | null = null): ResearchSetupRow {
    const row = this.#db
      .update(researchSetup)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(researchSetup.projectId, projectId))
      .returning()
      .get();
    this.#events.publish(projectId, 'setup', null, jobId);
    return row as ResearchSetupRow;
  }

  /** 폴더 안에 있는 파일의 상대 경로. 아니면 Claude 가 고치게 이유를 던진다. */
  #file(root: string, path: string, what: string): string {
    const rel = path === '' ? null : relativeInside(root, path);
    if (rel === null || rel === '' || !existsSync(join(root, rel)) || !statSync(join(root, rel)).isFile()) {
      throw new InputError(`${what} "${path}"가 폴더에 없는 파일입니다. 폴더 기준 상대 경로로 파일 하나를 적으세요.`);
    }
    return rel;
  }
}

/** 결과나 원고의 자리. 폴더 전체를 가리키면 모든 파일이 결과가 되므로 거부한다. */
function cleanPrefix(root: string, path: string): string {
  const rel = relativeInside(root, path);
  if (rel === null || rel === '' || rel.startsWith('governance') || rel.startsWith('.git')) {
    throw new InputError(`결과나 원고의 자리 "${path}"는 연구 폴더 안의 하위 폴더나 파일이어야 합니다.`);
  }
  // 훅은 `/` 로 끝나야 폴더로 본다. 아직 없는 자리는 확장자가 없으면 폴더다
  const abs = join(root, rel);
  const folder = path.endsWith('/') || (existsSync(abs) ? statSync(abs).isDirectory() : extname(rel) === '');
  return folder ? `${rel}/` : rel;
}
