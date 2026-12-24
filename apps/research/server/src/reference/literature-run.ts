import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { isFinished } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { desc, eq, notInArray } from 'drizzle-orm';

import type { LiteratureRunState } from '../api/research.ts';
import type { LiteratureRunView } from '../api/views.ts';
import type { ResearchDb } from '../db/open.ts';
import { type CandidateRow, literatureRun, type LiteratureRunRow, type ReferenceRow } from '../db/schema.ts';
import { ConflictError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { JobService } from '../jobs/job-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { CandidateService } from './candidate-service.ts';
import type { ReferenceService } from './reference-service.ts';

const FINAL: readonly LiteratureRunState[] = ['DONE', 'FAILED', 'STOPPED'];
/** 논문마다 arXiv, Crossref 에 묻는 사이의 쉼. arXiv 는 3초에 한 번을 부탁한다. */
const PAUSE_MS = 3000;

const waiting = (r: ReferenceRow) => r.status === 'NEW' || r.status === 'ANALYZING';

export interface LiteratureRunDeps {
  readonly projects: ProjectService;
  readonly references: ReferenceService;
  readonly candidates: CandidateService;
  readonly jobs: JobService;
}

/**
 * 「선행연구 찾기」: 찾기(`SEARCH`), 서재에 추가, 분석(`ANALYZE` 여럿), 비교(`COMPARE`),
 * 원문 검증(`VERIFY` 여럿)을 차례로 잇는다. 작업이 끝나는 알림으로
 * 다음 단계로 넘어가고, 단계를 DB 에 적어 재시작해도 이어 간다. 한 프로젝트에 한 번에 하나만 돈다.
 */
export class LiteratureRunService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #d: LiteratureRunDeps;
  readonly #pauseMs: number;
  readonly #adding = new Set<number>();
  #closed = false;

  constructor(db: ResearchDb, events: RecordEvents, deps: LiteratureRunDeps, pauseMs = PAUSE_MS) {
    this.#db = db;
    this.#events = events;
    this.#d = deps;
    this.#pauseMs = pauseMs;
    // JobService 가 먼저 구독해 두었으므로 여기서는 참고 문헌의 상태가 이미 맞춰져 있다
    deps.jobs.events.subscribe((m) => {
      if (m.type === 'job' && isFinished(m.job.status)) {
        this.#onJob(m.job);
      }
    });
  }

  #latest(projectId: number): LiteratureRunRow | null {
    return (
      this.#db.select().from(literatureRun).where(eq(literatureRun.projectId, projectId)).orderBy(desc(literatureRun.id)).limit(1).get() ??
      null
    );
  }

  #active(projectId: number): LiteratureRunRow | null {
    const run = this.#latest(projectId);
    return run === null || FINAL.includes(run.state) ? null : run;
  }

  /** 마지막 것. 시작한 적이 없으면 null. */
  view(projectId: number): LiteratureRunView | null {
    this.#d.projects.get(projectId);
    const run = this.#latest(projectId);
    if (run === null) {
      return null;
    }
    const refs = this.#references(run).filter((r) => r.file !== null);
    return {
      id: run.id,
      state: run.state,
      found: this.#found(run).length,
      added: run.referenceIds.length,
      held: run.held,
      analyzed: refs.filter((r) => !waiting(r)).length,
      toAnalyze: refs.length,
      error: run.error,
      startedAt: run.createdAt.getTime(),
      finishedAt: run.finishedAt?.getTime() ?? null,
    };
  }

  start(projectId: number): LiteratureRunView | null {
    if (this.#active(projectId) !== null) {
      throw new ConflictError('선행연구를 이미 찾고 있습니다.');
    }
    const job = this.#d.jobs.discover(projectId);
    this.#db.insert(literatureRun).values({ projectId, state: 'FINDING', searchJobId: job.id }).run();
    this.#events.publish(projectId, 'literature-run');
    return this.view(projectId);
  }

  /** 지금 단계의 작업을 중단한다. 이미 서재에 넣은 문헌과 끝난 분석은 남는다. */
  stop(projectId: number): LiteratureRunView | null {
    const run = this.#active(projectId);
    if (run !== null) {
      this.#finish(run, 'STOPPED');
      const { jobs } = this.#d;
      for (const j of jobs.active().filter((x) => x.scope === String(projectId))) {
        const { referenceId, quiet } = j.input as { readonly referenceId?: number; readonly quiet?: boolean };
        const analysis = j.kind === 'ANALYZE' && quiet === true && run.referenceIds.includes(referenceId ?? 0);
        const verifying = run.state === 'VERIFYING' && j.kind === 'VERIFY';
        if (j.id === run.searchJobId || j.id === run.compareJobId || analysis || verifying) {
          jobs.abort(j.id);
        }
      }
    }
    return this.view(projectId);
  }

  /** 기동 때: 앞 프로세스에서 하던 단계를 잇는다. 작업 줄을 돌린 뒤에 부른다. */
  resume(): void {
    for (const run of this.#db
      .select()
      .from(literatureRun)
      .where(notInArray(literatureRun.state, [...FINAL]))
      .all()) {
      if (run.state === 'ADDING') {
        void this.#add(run);
      } else if (run.state === 'ANALYZING') {
        this.#compareWhenReady(run);
      } else if (run.state === 'VERIFYING') {
        this.#doneWhenVerified(run);
      } else {
        const id = run.state === 'FINDING' ? run.searchJobId : run.compareJobId;
        const job = id === null ? null : this.#d.jobs.store.find(id);
        if (job === null) {
          this.#finish(run, 'FAILED', '작업 기록을 찾을 수 없습니다.');
        } else if (isFinished(job.status)) {
          this.#onJob(job);
        }
      }
    }
  }

  /** 추가하던 것은 지금 논문까지만 하고 멈춘다. 다음 기동의 `resume` 이 잇는다. */
  close(): void {
    this.#closed = true;
  }

  #onJob(job: Job): void {
    const projectId = Number(job.scope);
    const run = this.#closed || !Number.isInteger(projectId) ? null : this.#active(projectId);
    if (run === null) {
      return;
    }
    if (run.state === 'FINDING' && job.id === run.searchJobId) {
      if (job.status === 'ABORTED') {
        this.#finish(run, 'STOPPED');
      } else if (job.status === 'FAILED' && this.#found(run).length === 0) {
        this.#finish(run, 'FAILED', job.error);
      } else {
        // 시간이 다 돼 끝났어도 그때까지 찾은 것은 쓴다
        void this.#add(this.#set(run, { state: 'ADDING' }));
      }
    } else if (run.state === 'ANALYZING' && job.kind === 'ANALYZE') {
      this.#compareWhenReady(run);
    } else if (run.state === 'COMPARING' && job.id === run.compareJobId) {
      if (job.status === 'DONE') {
        // 검증은 JobService 가 비교의 끝에 이미 접수했다
        this.#doneWhenVerified(run);
      } else {
        this.#finish(run, job.status === 'ABORTED' ? 'STOPPED' : 'FAILED', job.error);
      }
    } else if (run.state === 'VERIFYING' && job.kind === 'VERIFY') {
      this.#doneWhenVerified(run);
    }
  }

  /** 검증이 하나 실패해도 찾기는 끝난 것이다. 그 판단은 「확인 전」으로 남아 다시 검증할 수 있다. */
  #doneWhenVerified(run: LiteratureRunRow): void {
    if (this.#d.jobs.verifying(run.projectId).length === 0) {
      this.#finish(run, 'DONE');
    } else if (run.state !== 'VERIFYING') {
      this.#set(run, { state: 'VERIFYING' });
    }
  }

  async #add(started: LiteratureRunRow): Promise<void> {
    const { projectId, id } = started;
    if (this.#adding.has(id)) {
      return;
    }
    this.#adding.add(id);
    try {
      let run: LiteratureRunRow | null = started;
      let held = 0;
      const pending = this.#found(started).filter((c) => c.state === 'PENDING');
      for (const [i, c] of pending.entries()) {
        if (i > 0) {
          await Bun.sleep(this.#pauseMs);
        }
        run = this.#adds(projectId, id);
        // 기다리는 사이 사람이 그 후보를 추가하거나 무시했을 수 있다
        if (run === null || this.#d.candidates.get(c.id).state !== 'PENDING') {
          if (run === null) {
            return;
          }
          continue;
        }
        const ref = await this.#d.candidates.acceptVerified(c.id);
        run = this.#adds(projectId, id);
        if (run === null) {
          return;
        }
        held += ref === null ? 1 : 0;
        run = this.#set(run, { held, ...(ref === null ? {} : { referenceIds: [...new Set([...run.referenceIds, ref.id])] }) });
      }
      this.#compareWhenReady(this.#set(run ?? started, { state: 'ANALYZING' }));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      log.warn(`프로젝트 ${projectId}의 선행연구를 서재에 넣지 못했습니다: ${why}`);
      const run = this.#adds(projectId, id);
      if (run !== null) {
        this.#finish(run, 'FAILED', why);
      }
    } finally {
      this.#adding.delete(id);
    }
  }

  /** 아직 추가하는 단계면 그 기록. 끝나는 중이거나 중단했으면 null. */
  #adds(projectId: number, id: number): LiteratureRunRow | null {
    const run = this.#closed ? null : this.#active(projectId);
    return run?.id === id && run.state === 'ADDING' ? run : null;
  }

  /** 넣은 문헌의 분석이 모두 끝났으면 비교로 넘어간다. 새로 비교할 것이 없으면 끝낸다. */
  #compareWhenReady(run: LiteratureRunRow): void {
    if (this.#references(run).some(waiting)) {
      return;
    }
    try {
      if (this.#d.jobs.compareTargets(run.projectId, true).length === 0) {
        this.#finish(run, 'DONE');
        return;
      }
      const job = this.#d.jobs.compare(run.projectId, true);
      this.#set(run, { state: 'COMPARING', compareJobId: job.id });
    } catch (e) {
      this.#finish(run, 'FAILED', e instanceof Error ? e.message : String(e));
    }
  }

  #found(run: LiteratureRunRow): CandidateRow[] {
    return this.#d.candidates.list(run.projectId).filter((c) => c.seenJobId === run.searchJobId);
  }

  #references(run: LiteratureRunRow): ReferenceRow[] {
    return this.#d.references.list(run.projectId).filter((r) => run.referenceIds.includes(r.id));
  }

  #finish(run: LiteratureRunRow, state: LiteratureRunState, error: string | null = null): void {
    this.#set(run, { state, error, finishedAt: new Date() });
  }

  #set(run: LiteratureRunRow, values: Partial<typeof literatureRun.$inferInsert>): LiteratureRunRow {
    const row = this.#db.update(literatureRun).set(values).where(eq(literatureRun.id, run.id)).returning().get();
    this.#events.publish(run.projectId, 'literature-run', run.id);
    return row ?? run;
  }
}
