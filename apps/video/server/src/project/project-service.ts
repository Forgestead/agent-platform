import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, desc, eq } from 'drizzle-orm';

import { type JobKind, STAGES } from '../api/stage-data.ts';
import type { ProjectSummary } from '../api/types.ts';
import { PROJECTS_DIR } from '../config/config.ts';
import type { VideoDatabase } from '../db/open.ts';
import { type ProjectRow, project, question } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { activeJobsOf } from '../jobs/views.ts';
import { currentVersion, projectStage, reviewPending } from '../stage/machine.ts';
import { readSnapshot } from '../stage/snapshot.ts';

/** 프로젝트 폴더 안의 세 폴더(설계 6.1). */
export const PROJECT_FOLDERS = ['materials', 'briefs', 'outputs'] as const;

export const NAME_MAX = 80;

const FOLDER = new RegExp(`^${PROJECTS_DIR}/\\d+$`);

export interface ProjectDeps {
  readonly db: VideoDatabase['db'];
  readonly home: string;
  readonly jobs: JobStore;
  readonly records: RecordEvents;
  /** 지울 때 그 프로젝트의 작업을 멈춘다(core `JobQueue.abort`). */
  readonly abortJob: (id: number) => boolean;
}

/**
 * 프로젝트 = 홈 아래 `projects/<id>/` 폴더 하나(설계 6.1). 폴더 경로는 홈 기준 상대 경로로 둔다 — 홈을 옮겨도 이어진다.
 */
export class ProjectService {
  constructor(private readonly deps: ProjectDeps) {}

  create(name: string): ProjectRow {
    const clean = cleanName(name);
    const row = this.deps.db.transaction((tx) => {
      const inserted = tx.insert(project).values({ name: clean, folder: '' }).returning().get();
      const folder = `${PROJECTS_DIR}/${inserted.id}`;
      return tx.update(project).set({ folder }).where(eq(project.id, inserted.id)).returning().get();
    });
    for (const sub of PROJECT_FOLDERS) {
      mkdirSync(join(this.dir(row), sub), { recursive: true });
    }
    this.deps.records.publish({ projectId: row.id, what: 'project' });
    return row;
  }

  get(id: number): ProjectRow {
    const row = this.deps.db.select().from(project).where(eq(project.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`프로젝트를 찾을 수 없습니다(#${id}).`);
    }
    return row;
  }

  /** 프로젝트 폴더의 절대 경로. */
  dir(row: ProjectRow): string {
    return join(this.deps.home, row.folder);
  }

  /** 프로젝트 폴더의 절대 경로(DB 의 폴더 값이 `projects/<번호>` 꼴이 아니면 거부한다 — 홈 밖을 가리키지 못하게). */
  dirOf(id: number): string {
    const row = this.get(id);
    if (!FOLDER.test(row.folder)) {
      throw new InputError(`프로젝트 폴더 값이 잘못되었습니다(#${id}: ${row.folder}).`);
    }
    return this.dir(row);
  }

  list(): ProjectSummary[] {
    return this.deps.db
      .select()
      .from(project)
      .orderBy(desc(project.id))
      .all()
      .map((row) => this.summary(row));
  }

  summary(row: ProjectRow): ProjectSummary {
    const s = readSnapshot(this.deps.db, this.deps.jobs, row.id);
    const open = this.deps.db
      .select({ id: question.id })
      .from(question)
      .where(and(eq(question.projectId, row.id), eq(question.status, 'OPEN')))
      .all().length;
    const active = activeJobsOf(this.deps.jobs, row.id)[0];
    const stages = Object.fromEntries(
      STAGES.map((stage) => {
        const cur = currentVersion(s, stage);
        return [stage, cur === null ? null : { version: cur.version, status: cur.status }];
      }),
    ) as ProjectSummary['stages'];
    return {
      id: row.id,
      name: row.name,
      stage: projectStage(s),
      createdAt: row.createdAt.getTime(),
      folderMissing: !existsSync(this.dir(row)),
      materials: {
        total: s.materials.length,
        done: s.materials.filter((m) => m.status === 'DONE').length,
        analyzing: s.materials.filter((m) => m.status === 'NEW' || m.status === 'ANALYZING').length,
        failed: s.materials.filter((m) => m.status === 'FAILED').length,
      },
      briefs: s.briefs,
      reviewPending: reviewPending(s),
      openQuestions: open,
      stages,
      activeJob:
        active === undefined ? null : { id: active.id, kind: active.kind as JobKind, status: active.status as 'QUEUED' | 'RUNNING' },
    };
  }

  rename(id: number, name: string): ProjectRow {
    this.get(id);
    const row = this.deps.db.update(project).set({ name: cleanName(name) }).where(eq(project.id, id)).returning().get();
    this.deps.records.publish({ projectId: id, what: 'project' });
    return row;
  }

  /** 프로젝트를 지운다: 작업을 멈추고, 행(자료·판·질문은 함께)과 폴더를 지운다. */
  remove(id: number): void {
    const dir = this.dirOf(id);
    for (const job of activeJobsOf(this.deps.jobs, id)) {
      this.deps.abortJob(job.id);
    }
    this.deps.db.delete(project).where(eq(project.id, id)).run();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      log.warn(`프로젝트 폴더를 지우지 못했습니다(${dir}): ${(e as Error).message}`);
    }
    this.deps.records.publish({ projectId: id, what: 'project' });
  }

  /** 단계가 바뀌었을 수 있다 — 지금 상태에서 다시 계산해 저장한다. */
  refreshStage(id: number): void {
    const stage = projectStage(readSnapshot(this.deps.db, this.deps.jobs, id));
    this.deps.db.update(project).set({ stage }).where(eq(project.id, id)).run();
  }
}

function cleanName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean === '') {
    throw new InputError('프로젝트 이름을 넣으세요.');
  }
  if ([...clean].length > NAME_MAX) {
    throw new InputError(`프로젝트 이름은 ${NAME_MAX}자까지입니다.`);
  }
  return clean;
}
