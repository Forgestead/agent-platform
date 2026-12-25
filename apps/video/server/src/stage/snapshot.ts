import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { and, eq } from 'drizzle-orm';

import type { JobKind } from '../api/stage-data.ts';
import type { VideoDatabase } from '../db/open.ts';
import { asset, project, stageOutput } from '../db/schema.ts';
import { activeJobsOf } from '../jobs/views.ts';
import { effectiveProduction, type Snapshot } from './machine.ts';

/** 읽기만 하는 DB(트랜잭션 안에서도 쓴다). */
export type DbReader = Pick<VideoDatabase['db'], 'select'>;

/** 상태 기계에 넘길 프로젝트 하나의 지금 상태. */
export function readSnapshot(db: DbReader, jobs: JobStore, projectId: number): Snapshot {
  const versions = db
    .select({
      id: stageOutput.id,
      stage: stageOutput.stage,
      version: stageOutput.version,
      status: stageOutput.status,
      jobId: stageOutput.jobId,
    })
    .from(stageOutput)
    .where(eq(stageOutput.projectId, projectId))
    .all();
  const materials = db
    .select({ id: asset.id, file: asset.file, status: asset.status })
    .from(asset)
    .where(and(eq(asset.projectId, projectId), eq(asset.kind, 'MATERIAL')))
    .all();
  const briefs = db
    .select({ id: asset.id })
    .from(asset)
    .where(and(eq(asset.projectId, projectId), eq(asset.kind, 'BRIEF')))
    .all().length;
  const activeJobs = activeJobsOf(jobs, projectId).map((j) => ({ id: j.id, kind: j.kind as JobKind }));
  const chosen = db.select({ production: project.production }).from(project).where(eq(project.id, projectId)).get()?.production ?? null;
  return { versions, materials, briefs, activeJobs, production: effectiveProduction(chosen, { versions, activeJobs }) };
}
