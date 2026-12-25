import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, asc, eq, inArray } from 'drizzle-orm';

import { findingComments } from '../api/check.ts';
import { type FeedbackComment, type JobKind, type ScriptData, STAGE_LABELS, type StageData, type StageName } from '../api/stage-data.ts';
import type { AssetService } from '../asset/asset-service.ts';
import { type CheckService, pickFindings } from '../check/check-service.ts';
import type { VideoDatabase } from '../db/open.ts';
import { question, type QuestionRow, stageOutput, type StageOutputRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { ProjectService } from '../project/project-service.ts';
import { itemsOf } from './diff.ts';
import { decideApprove, decideChatEdit, decideEdit, decideFeedback, decideRun, decideSave, TransitionError } from './machine.ts';
import { stageFileName, stageMarkdown } from './markdown.ts';
import { timeScript } from './reading-time.ts';
import { applyScriptEdits, type ScriptSectionEdit } from './script-edit.ts';
import { readSnapshot } from './snapshot.ts';

/** 단계 작업의 입력(`job.input`). 다시 하기(REVISE)는 피드백을 남긴 판을 가리킨다. */
export interface StageJobInput {
  readonly stage: StageName;
  readonly versionId?: number;
}

export interface StageDeps {
  readonly db: VideoDatabase['db'];
  readonly jobs: JobStore;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly records: RecordEvents;
  readonly checks: CheckService;
  /** 작업 접수(core `JobQueue.submit`). */
  readonly submit: (kind: JobKind, scope: string, title: string, input: StageJobInput) => Job;
  /** 「AI 제작」인 프로젝트의 대본을 승인했다: 영상 작업을 넣는다. 지금 넣을 수 없으면 null. */
  readonly produce: (projectId: number) => Job | null;
}

export interface FeedbackInput {
  readonly text: string;
  readonly comments: readonly FeedbackComment[];
}

export const TEXT_MAX = 4000;
export const OPEN_QUESTIONS_MAX = 10;

/**
 * 단계(기획·대본·장면)의 판, 검토, 질문(설계 6.4). 전이 판단은 `machine.ts`, 여기서는 그 결정을 한 트랜잭션으로 적용하고
 * 단계 문서를 쓰고 작업을 접수한다.
 */
export class StageService {
  constructor(private readonly deps: StageDeps) {}

  /** 기획 시작 / 다시 만들기(현재 판이 없거나 STALE). */
  run(projectId: number, stage: StageName): Job {
    this.deps.projects.get(projectId);
    decideRun(this.snapshot(projectId), stage);
    const job = this.deps.submit(stage, String(projectId), `${STAGE_LABELS[stage]} 만들기`, { stage });
    this.changed(projectId, stage);
    return job;
  }

  /** 맞춤 도구(`save_plan`·`save_script`·`save_scenes`)가 부른다: 새 판(또는 같은 작업의 판 고치기). */
  save(projectId: number, stage: StageName, jobId: number, data: StageData): StageOutputRow {
    this.contentChanging(projectId, stage);
    const row = this.deps.db.transaction((tx) => {
      const decision = decideSave(readSnapshot(tx, this.deps.jobs, projectId), stage, jobId);
      if (decision.kind === 'update') {
        return tx.update(stageOutput).set({ data }).where(eq(stageOutput.id, decision.id)).returning().get();
      }
      if (decision.supersede.length > 0) {
        tx.update(stageOutput)
          .set({ status: 'SUPERSEDED' })
          .where(inArray(stageOutput.id, [...decision.supersede]))
          .run();
      }
      if (decision.stale.length > 0) {
        tx.update(stageOutput)
          .set({ status: 'STALE' })
          .where(inArray(stageOutput.id, [...decision.stale]))
          .run();
      }
      return tx.insert(stageOutput).values({ projectId, stage, version: decision.version, data, status: 'DRAFT', jobId }).returning().get();
    });
    this.writeMarkdown(row);
    this.changed(projectId, stage, row.id);
    return row;
  }

  /** 채팅의 부분 수정: 현재 판을 고친 내용을 새 판으로(같은 차례면 그 판을 고쳐) 저장한다. */
  saveFromChat(projectId: number, stage: StageName, jobId: number, data: StageData): StageOutputRow {
    decideChatEdit(this.snapshot(projectId), stage, jobId);
    return this.save(projectId, stage, jobId, data);
  }

  /** 승인: DRAFT -> APPROVED, 다음 작업 접수(대본 뒤는 제작 방식을 따르고, 장면이면 끝). */
  approve(projectId: number, stage: StageName, versionId: number): { readonly version: StageOutputRow; readonly next: Job | null } {
    const snapshot = this.snapshot(projectId);
    const decision = decideApprove(snapshot, stage, versionId);
    const version = this.deps.db
      .update(stageOutput)
      .set({ status: 'APPROVED' })
      .where(eq(stageOutput.id, decision.approve))
      .returning()
      .get();
    const next =
      decision.next === null
        ? stage === 'SCRIPT' && snapshot.production === 'AI'
          ? this.deps.produce(projectId)
          : null
        : this.deps.submit(decision.next, String(projectId), `${STAGE_LABELS[decision.next]} 만들기`, { stage: decision.next });
    this.changed(projectId, stage, version.id);
    return { version, next };
  }

  /** 피드백: 현재 판에 남기고(전체 글 + 항목별 코멘트) 다시 하기를 접수한다. */
  feedback(projectId: number, stage: StageName, versionId: number, input: FeedbackInput): Job {
    const decision = decideFeedback(this.snapshot(projectId), stage, versionId);
    const row = this.version(versionId);
    const known = itemsOf(stage, row.data);
    const comments = input.comments.map((c) => ({ item: c.item.trim(), text: c.text.trim() })).filter((c) => c.text !== '');
    for (const c of comments) {
      if (!known.has(c.item)) {
        throw new InputError(`이 버전에 없는 항목에 단 코멘트입니다(${c.item}).`);
      }
      checkLength('코멘트', c.text);
    }
    const text = input.text.trim();
    checkLength('피드백', text);
    if (text === '' && comments.length === 0) {
      throw new InputError('피드백이나 항목 코멘트를 하나 이상 남기세요.');
    }
    this.deps.db
      .update(stageOutput)
      .set({ feedback: { text, comments, at: Date.now() } })
      .where(eq(stageOutput.id, decision.versionId))
      .run();
    this.contentChanging(projectId, stage);
    const job = this.deps.submit('REVISE', String(projectId), `피드백 반영: ${STAGE_LABELS[stage]} v${row.version} 피드백`, {
      stage,
      versionId: decision.versionId,
    });
    this.changed(projectId, stage, row.id);
    return job;
  }

  /**
   * 대본 직접 고치기: 현재 판의 내레이션, 화면 글, 초를 사람이 고쳐 새 판(DRAFT, 작업 없음 `jobId` null)으로 저장한다.
   * 읽는 시간은 프로젝트의 말하기 속도로 다시 잰다. 앞 판은 SUPERSEDED, 장면의 현재 판은 STALE(저장과 같다).
   */
  editScript(projectId: number, versionId: number, edits: readonly ScriptSectionEdit[], charsPerSec: number): StageOutputRow {
    const row = this.deps.db.transaction((tx) => {
      const decision = decideEdit(readSnapshot(tx, this.deps.jobs, projectId), 'SCRIPT', versionId);
      const current = this.version(versionId);
      const data = timeScript(applyScriptEdits(current.data as ScriptData, edits), charsPerSec);
      if (decision.supersede.length > 0) {
        tx.update(stageOutput)
          .set({ status: 'SUPERSEDED' })
          .where(inArray(stageOutput.id, [...decision.supersede]))
          .run();
      }
      if (decision.stale.length > 0) {
        tx.update(stageOutput)
          .set({ status: 'STALE' })
          .where(inArray(stageOutput.id, [...decision.stale]))
          .run();
      }
      return tx
        .insert(stageOutput)
        .values({ projectId, stage: 'SCRIPT', version: decision.version, data, status: 'DRAFT', jobId: null })
        .returning()
        .get();
    });
    this.contentChanging(projectId, 'SCRIPT');
    this.writeMarkdown(row);
    this.changed(projectId, 'SCRIPT', row.id);
    return row;
  }

  /** 현재 대본의 내용 검증을 시작한다. 승인을 막지 않는다. */
  checkScript(projectId: number, versionId: number): Job {
    const current = this.current(projectId, 'SCRIPT');
    if (current === null || current.id !== versionId) {
      throw new TransitionError('이전 버전입니다. 현재 버전에서 검증하세요.');
    }
    return this.deps.checks.startScript(current);
  }

  /** 고른 지적(차례 번호, 0부터)을 사람이 쓴 피드백과 함께 보내 대본을 다시 만든다. */
  fixScript(projectId: number, versionId: number, picked: readonly number[], input: FeedbackInput): Job {
    const check = this.deps.checks.ofVersion(versionId);
    const findings = pickFindings(check, picked);
    return this.feedback(projectId, 'SCRIPT', versionId, { text: input.text, comments: [...input.comments, ...findingComments(findings)] });
  }

  /** 에이전트가 새 대본을 남겼다: 내용 검증을 켜 두었으면 다른 에이전트가 대조한다. */
  afterStageJob(row: StageOutputRow): void {
    if (
      row.stage === 'SCRIPT' &&
      this.current(row.projectId, 'SCRIPT')?.id === row.id &&
      this.deps.projects.get(row.projectId).checkContent
    ) {
      this.deps.checks.startScript(row);
    }
  }

  /** 옛 대본을 끝까지 검증하지 않는다(다음 작업이 그만큼 기다린다). */
  private contentChanging(projectId: number, stage: StageName): void {
    if (stage !== 'SCENES') {
      this.deps.checks.stopScripts(projectId);
    }
  }

  /** `ask_question`: 「확인할 것」 질문. 그 단계에 같은 글의 질문이 있으면(열렸든 답했든) 그것을 돌려준다. */
  ask(projectId: number, stage: StageName, jobId: number, text: string, why: string): QuestionRow {
    const inStage = this.questions(projectId).filter((q) => q.stage === stage);
    const same = inStage.find((q) => q.text === text.trim());
    if (same !== undefined) {
      return same;
    }
    const open = inStage.filter((q) => q.status === 'OPEN');
    if (open.length >= OPEN_QUESTIONS_MAX) {
      throw new InputError(`열린 질문이 이미 ${OPEN_QUESTIONS_MAX}개입니다. 꼭 필요한 것만 물으세요.`);
    }
    const row = this.deps.db
      .insert(question)
      .values({ projectId, stage, text: text.trim(), why: why.trim(), status: 'OPEN', jobId })
      .returning()
      .get();
    this.deps.records.publish({ projectId, what: 'question', stage, id: row.id });
    return row;
  }

  /** 질문에 답한다(다시 답하면 고친다). 답은 다음 실행의 시스템 프롬프트에 실린다. */
  answer(projectId: number, questionId: number, answer: string): QuestionRow {
    const clean = answer.trim();
    if (clean === '') {
      throw new InputError('답을 넣으세요.');
    }
    checkLength('답', clean);
    const existing = this.deps.db.select().from(question).where(eq(question.id, questionId)).get();
    if (existing === undefined || existing.projectId !== projectId) {
      throw new NotFoundError(`질문을 찾을 수 없습니다(#${questionId}).`);
    }
    const row = this.deps.db
      .update(question)
      .set({ answer: clean, status: 'ANSWERED', answeredAt: new Date() })
      .where(eq(question.id, questionId))
      .returning()
      .get();
    this.deps.records.publish({ projectId, what: 'question', stage: row.stage, id: row.id });
    return row;
  }

  questions(projectId: number): QuestionRow[] {
    return this.deps.db.select().from(question).where(eq(question.projectId, projectId)).orderBy(asc(question.id)).all();
  }

  /** 단계의 판들(낮은 판부터). */
  versions(projectId: number, stage: StageName): StageOutputRow[] {
    return this.deps.db
      .select()
      .from(stageOutput)
      .where(and(eq(stageOutput.projectId, projectId), eq(stageOutput.stage, stage)))
      .orderBy(asc(stageOutput.version))
      .all();
  }

  /** 현재 판(SUPERSEDED 가 아닌 가장 높은 판). */
  current(projectId: number, stage: StageName): StageOutputRow | null {
    return (
      this.versions(projectId, stage)
        .filter((v) => v.status !== 'SUPERSEDED')
        .at(-1) ?? null
    );
  }

  /** 승인된 현재 판. */
  approved(projectId: number, stage: StageName): StageOutputRow | null {
    const cur = this.current(projectId, stage);
    return cur?.status === 'APPROVED' ? cur : null;
  }

  version(id: number): StageOutputRow {
    const row = this.deps.db.select().from(stageOutput).where(eq(stageOutput.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`버전을 찾을 수 없습니다(#${id}).`);
    }
    return row;
  }

  /** 이 판을 누가 만들었나: 단계 작업, 채팅의 부분 수정, 사람(직접 고치기). */
  authorOf(row: StageOutputRow): 'stage' | 'chat' | 'person' {
    if (row.jobId === null) {
      return 'person';
    }
    return this.deps.jobs.find(row.jobId)?.kind === 'CHAT' ? 'chat' : 'stage';
  }

  /** 이 작업이 남긴 판(없으면 null). */
  versionOfJob(jobId: number): StageOutputRow | null {
    return this.deps.db.select().from(stageOutput).where(eq(stageOutput.jobId, jobId)).get() ?? null;
  }

  /**
   * 말하기 속도를 바꾼 뒤: 그 프로젝트의 모든 대본 판의 읽는 시간과 넘침을 새 속도로 다시 재고 단계 문서를 다시 쓴다.
   * 내레이션과 초는 그대로라 판 비교(`diff.ts`)에는 바뀐 항목이 없다. 설정을 바꿀 수 있을 때만(단계 작업이 없을 때) 부른다.
   */
  retimeScripts(projectId: number, charsPerSec: number): number {
    const rows = this.versions(projectId, 'SCRIPT');
    for (const row of rows) {
      const data = timeScript((row.data as ScriptData).sections, charsPerSec);
      const updated = this.deps.db.update(stageOutput).set({ data }).where(eq(stageOutput.id, row.id)).returning().get();
      this.writeMarkdown(updated);
    }
    if (rows.length > 0) {
      this.deps.records.publish({ projectId, what: 'stage', stage: 'SCRIPT' });
    }
    return rows.length;
  }

  snapshot(projectId: number) {
    return readSnapshot(this.deps.db, this.deps.jobs, projectId);
  }

  /** 단계 문서 파일(`outputs/<단계>.v<판>.md`)을 기록에서 다시 쓴다. */
  writeMarkdown(row: StageOutputRow): string {
    const dir = join(this.deps.projects.dirOf(row.projectId), 'outputs');
    mkdirSync(dir, { recursive: true });
    const names = new Map(this.deps.assets.list(row.projectId, 'MATERIAL').map((a) => [a.id, a.file]));
    const file = stageFileName(row.stage, row.version);
    writeFileSync(join(dir, file), stageMarkdown(row.stage, row.version, row.data, names, { withSettings: true }), 'utf8');
    return `outputs/${file}`;
  }

  private changed(projectId: number, stage: StageName, id?: number): void {
    this.deps.projects.refreshStage(projectId);
    this.deps.records.publish({ projectId, what: 'stage', stage, ...(id === undefined ? {} : { id }) });
  }
}

function checkLength(what: string, text: string): void {
  if ([...text].length > TEXT_MAX) {
    throw new InputError(`${what}은(는) ${TEXT_MAX}자까지입니다.`);
  }
}
