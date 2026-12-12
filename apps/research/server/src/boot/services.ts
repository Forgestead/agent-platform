import { runClaude } from '@forgestead/agent-core/claude/runner.ts';

import type { ResearchDb } from '../db/database.ts';
import { RecordEvents } from '../events/record-events.ts';
import { ExperimentService } from '../experiment/experiment-service.ts';
import type { RunFn } from '../jobs/handlers.ts';
import { JobService } from '../jobs/job-service.ts';
import { ProjectService } from '../project/project-service.ts';
import { CandidateService } from '../reference/candidate-service.ts';
import { type Downloaded, downloadPdf } from '../reference/download.ts';
import { ReferenceService } from '../reference/reference-service.ts';
import { RecordService } from '../record/record-service.ts';
import type { ToolServices } from '../tools/research-tools.ts';

export interface AppServices extends ToolServices {
  readonly recordEvents: RecordEvents;
  readonly jobs: JobService;
}

export interface ServiceDeps {
  /** 실행기(기본 core `runClaude`). */
  readonly run?: RunFn;
  readonly model: string | null;
  readonly download?: (url: string) => Promise<Downloaded>;
  readonly windows?: () => boolean;
}

/** 조립 한 곳: 서비스를 만들고 서로 잇는다. */
export function createServices(db: ResearchDb, deps: ServiceDeps): AppServices {
  const recordEvents = new RecordEvents();
  const projects = new ProjectService(db, recordEvents);
  const references = new ReferenceService(db, recordEvents, projects);
  const records = new RecordService(db, recordEvents, projects, references);
  const experiments = new ExperimentService(db, recordEvents, projects, deps.windows === undefined ? {} : { windows: deps.windows });
  // 후보 「추가」로 받은 PDF 의 분석 접수는 작업 서비스가 한다(만든 뒤에 잇는다)
  let jobs: JobService | null = null;
  const candidates = new CandidateService(db, recordEvents, projects, references, {
    download: deps.download ?? ((url) => downloadPdf(url)),
    analyze: (ref) => {
      jobs?.analyze(ref);
    },
  });
  // 앞 실행이 「추가」 도중 끝났으면 그 후보를 대기로 되돌린다
  candidates.releaseStale();
  const tools: ToolServices = { projects, references, candidates, records, experiments };
  jobs = new JobService(db, tools, { run: deps.run ?? ((request) => runClaude(request)), model: deps.model });
  return { ...tools, recordEvents, jobs };
}
