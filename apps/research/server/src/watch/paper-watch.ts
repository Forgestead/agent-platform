import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { dayList, DAYS, isDue, nextRun, RUN_AT } from '@forgestead/agent-core/platform/timetable.ts';
import { eq } from 'drizzle-orm';

import { WATCH_KEYWORD_CHARS, WATCH_KEYWORDS } from '../api/research.ts';
import type { PaperWatchView } from '../api/views.ts';
import type { ResearchDb } from '../db/open.ts';
import { paperWatch, type PaperWatchRow } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { JobService } from '../jobs/job-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { CandidateService } from '../reference/candidate-service.ts';

export interface PaperWatchInput {
  readonly keywords: readonly string[];
  readonly days: readonly string[];
  readonly runAt: string;
  readonly enabled: boolean;
}

/** 저장하지 않은 프로젝트의 처음 값: 꺼짐, 매주 월요일 09:00. */
const DEFAULTS = {
  keywords: [],
  days: 'MON',
  runAt: '09:00',
  enabled: false,
  lastRunAt: null,
  updatedAt: null,
  lastJobId: null,
  lastError: null,
};
const DAY_MS = 24 * 60 * 60 * 1000;
/** 처음이거나 지난번을 마치지 못했을 때 거슬러 올라가는 기간. */
const FIRST_DAYS = 30;
/** 검색에 늦게 잡히는 논문을 놓치지 않게 지난번보다 더 거슬러 올라가는 기간. 겹친 것은 후보 기록이 합친다. */
const OVERLAP_DAYS = 7;

/** 새 논문 자동 검색: 프로젝트마다 하나. 정한 요일과 시각이 되면 새로 나온 논문만 찾는 `SEARCH` 작업을 접수한다. */
export class PaperWatchService {
  readonly #db: ResearchDb;
  readonly #events: RecordEvents;
  readonly #projects: ProjectService;
  readonly #candidates: CandidateService;
  readonly #jobs: Pick<JobService, 'searchNew' | 'store'>;
  readonly #now: () => number;

  constructor(
    db: ResearchDb,
    events: RecordEvents,
    projects: ProjectService,
    candidates: CandidateService,
    jobs: Pick<JobService, 'searchNew' | 'store'>,
    now: () => number = Date.now,
  ) {
    this.#db = db;
    this.#events = events;
    this.#projects = projects;
    this.#candidates = candidates;
    this.#jobs = jobs;
    this.#now = now;
  }

  #row(projectId: number): PaperWatchRow | null {
    return this.#db.select().from(paperWatch).where(eq(paperWatch.projectId, projectId)).get() ?? null;
  }

  view(projectId: number): PaperWatchView {
    this.#projects.get(projectId);
    const w = this.#row(projectId) ?? DEFAULTS;
    const job = w.lastJobId === null ? null : this.#jobs.store.find(w.lastJobId);
    return {
      keywords: w.keywords,
      days: dayList(w.days),
      runAt: w.runAt,
      enabled: w.enabled,
      nextRunAt: nextRun(w, new Date(this.#now()))?.getTime() ?? null,
      lastRunAt: w.lastRunAt?.getTime() ?? null,
      lastStatus: job?.status ?? null,
      lastFound: job === null ? 0 : this.found(projectId, job.id),
      lastError: w.lastError ?? job?.error ?? null,
    };
  }

  /** 그 작업이 새로 남긴 후보 수(있던 후보와 합친 것은 세지 않는다). */
  found(projectId: number, jobId: number): number {
    return this.#candidates.list(projectId).filter((c) => c.jobId === jobId).length;
  }

  save(projectId: number, input: PaperWatchInput): PaperWatchView {
    this.#projects.get(projectId);
    const keywords = [...new Set(input.keywords.map((k) => k.replace(/\s+/g, ' ').trim()).filter((k) => k !== ''))];
    if (keywords.length > WATCH_KEYWORDS || keywords.some((k) => k.length > WATCH_KEYWORD_CHARS)) {
      throw new InputError(`키워드는 ${WATCH_KEYWORDS}개까지, 하나에 ${WATCH_KEYWORD_CHARS}자까지 넣을 수 있습니다.`);
    }
    if (input.enabled && keywords.length === 0) {
      throw new InputError('키워드를 하나 이상 넣어 주세요.');
    }
    if (!RUN_AT.test(input.runAt)) {
      throw new InputError('시각은 HH:mm 형식(예: 09:00)으로 입력하세요.');
    }
    const days = dayList(input.days.join(','));
    if (days.length !== input.days.length) {
      throw new InputError(`요일은 ${DAYS.join(', ')} 중에서 고르세요.`);
    }
    const values = {
      keywords,
      days: days.length === DAYS.length ? '' : days.join(','),
      runAt: input.runAt,
      enabled: input.enabled,
      updatedAt: new Date(this.#now()),
    };
    this.#db
      .insert(paperWatch)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: paperWatch.projectId, set: values })
      .run();
    this.#events.publish(projectId, 'paper-watch');
    return this.view(projectId);
  }

  /** 1분마다 부른다. 때가 된 것만 접수한다. 접수하지 못해도 그날 치는 쓴 것으로 적어 1분마다 되풀이하지 않는다. */
  tick(): void {
    const now = this.#now();
    for (const w of this.#db.select().from(paperWatch).where(eq(paperWatch.enabled, true)).all()) {
      if (this.#projects.isClosed(w.projectId) || !isDue(w, new Date(now))) {
        continue;
      }
      let job: Job | null = null;
      let error: string | null = null;
      try {
        const last = w.lastJobId === null ? null : this.#jobs.store.find(w.lastJobId);
        // 지난번 것이 아직 줄에 있으면(긴 실험, 사용량 한도) 쌓지 않는다
        if (last !== null && (last.status === 'QUEUED' || last.status === 'RUNNING')) {
          continue;
        }
        // 지난번이 실패했거나 중단됐으면 그 기간도 다시 본다
        const from =
          w.lastRunAt === null || last?.status !== 'DONE' ? now - FIRST_DAYS * DAY_MS : w.lastRunAt.getTime() - OVERLAP_DAYS * DAY_MS;
        job = this.#jobs.searchNew(w.projectId, w.keywords, new Date(from));
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
        log.warn(`프로젝트 ${w.projectId}의 새 논문 자동 검색을 시작하지 못했습니다: ${error}`);
      }
      this.#db
        .update(paperWatch)
        // 시작하지 못했으면 찾은 기간이 비지 않게 지난 실행 시각 대신 오류만 남기고, 고친 시각으로 오늘 치를 넘긴다
        .set(
          error === null
            ? { lastRunAt: new Date(now), lastJobId: job!.id, lastError: null }
            : { updatedAt: new Date(now), lastError: error },
        )
        .where(eq(paperWatch.projectId, w.projectId))
        .run();
      this.#events.publish(w.projectId, 'paper-watch');
    }
  }
}
