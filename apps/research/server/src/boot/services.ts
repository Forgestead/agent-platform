import { join } from 'node:path';

import { runClaude } from '@forgestead/agent-core/claude/runner.ts';

import type { ResearchDb } from '../db/open.ts';
import { RecordEvents } from '../events/record-events.ts';
import { ExperimentService } from '../experiment/experiment-service.ts';
import type { Executor } from '../harness/executor.ts';
import { type GitOps, LocalGit } from '../harness/git.ts';
import { GhCli, type GitHost } from '../harness/github.ts';
import { HarnessService } from '../harness/harness-service.ts';
import { RunService } from '../harness/runs.ts';
import { HarnessStore } from '../harness/store.ts';
import type { RunFn } from '../jobs/handlers.ts';
import { JobService } from '../jobs/job-service.ts';
import { hostGitIdentity } from '../jobs/shell-git.ts';
import { ProjectService } from '../project/project-service.ts';
import { RecordService } from '../record/record-service.ts';
import type { Address, Work } from '../reference/address.ts';
import { CandidateService } from '../reference/candidate-service.ts';
import { type Downloaded, downloadPdf } from '../reference/download.ts';
import { ReferenceService } from '../reference/reference-service.ts';
import type { ToolServices } from '../tools/research-tools.ts';

export interface AppServices extends ToolServices {
  readonly recordEvents: RecordEvents;
  readonly jobs: JobService;
  readonly harness: HarnessService;
  readonly harnessStore: HarnessStore;
  readonly runs: RunService;
}

export interface ServiceDeps {
  /** 실행기(기본 core `runClaude`). */
  readonly run?: RunFn;
  readonly model: string | null;
  /** 생각 수준. 없거나 null 이면 Claude Code 기본. */
  readonly effort?: string | null;
  /** 기본 실행기가 쓸 Claude Code 실행 파일(`CLAUDE_EXE_COMMAND`). 없거나 null 이면 core 가 찾는다. */
  readonly executable?: string | null;
  readonly download?: (url: string) => Promise<Downloaded>;
  /** 주소(arXiv, DOI)의 서지 정보 묻기(시험이 바꾼다). 없으면 arXiv API, Crossref. */
  readonly lookup?: (address: Address) => Promise<Work>;
  readonly windows?: () => boolean;
  /** 이 PC 에 없는 샌드박스 도구(시험이 바꾼다). 없으면 PATH 를 본다. */
  readonly sandboxMissing?: () => readonly string[];
  /** 샌드박스 셸이 읽지도 쓰지도 못하게 더 막는 절대 경로. `main.ts` 가 플랫폼 알림 폴더를 넣는다. */
  readonly shellDenyPaths?: readonly string[];
  /** 앱 홈(하네스의 작업 트리와 실행 로그를 둔다). 없으면 현재 폴더. */
  readonly home?: string;
  /** 하네스의 git, GitHub, 실행 위치(시험이 바꾼다). */
  readonly git?: GitOps;
  readonly gitHost?: GitHost;
  readonly executor?: (setting: string) => Executor;
  /** PR 검사를 다시 보는 간격과 상한(시험이 줄인다). */
  readonly ciPollMs?: number;
  readonly ciTimeoutMs?: number;
}

/** 조립 한 곳: 서비스를 만들고 서로 잇는다. */
export function createServices(db: ResearchDb, deps: ServiceDeps): AppServices {
  const recordEvents = new RecordEvents();
  const projects = new ProjectService(db, recordEvents);
  const references = new ReferenceService(db, recordEvents, projects);
  const records = new RecordService(db, recordEvents, projects, references);
  const experiments = new ExperimentService(db, recordEvents, projects, {
    ...(deps.windows === undefined ? {} : { windows: deps.windows }),
    ...(deps.sandboxMissing === undefined ? {} : { sandboxMissing: deps.sandboxMissing }),
  });
  // 후보 「추가」로 받은 PDF 의 분석 접수는 작업 서비스가 한다(만든 뒤에 잇는다)
  let jobs: JobService | null = null;
  const candidates = new CandidateService(db, recordEvents, projects, references, {
    download: deps.download ?? ((url) => downloadPdf(url)),
    ...(deps.lookup === undefined ? {} : { lookup: deps.lookup }),
    analyze: (ref) => {
      jobs?.analyze(ref);
    },
  });
  // 앞 실행이 「추가」 도중 끝났으면 그 후보를 대기로 되돌린다
  candidates.releaseStale();
  const tools: ToolServices = { projects, references, candidates, records, experiments };
  const executable = deps.executable ?? null;
  const run: RunFn = deps.run ?? ((request) => runClaude(request, executable === null ? {} : { executable }));
  jobs = new JobService(db, tools, {
    run,
    model: deps.model,
    effort: deps.effort ?? null,
    ...(deps.shellDenyPaths === undefined ? {} : { shellDenyPaths: deps.shellDenyPaths }),
  });
  const home = deps.home ?? process.cwd();
  const harnessStore = new HarnessStore(db, recordEvents);
  const git = deps.git ?? new LocalGit();
  let harness: HarnessService | null = null;
  const runs = new RunService({
    store: harnessStore,
    git,
    logDir: join(home, 'logs', 'runs'),
    ...(deps.executor === undefined ? {} : { executor: deps.executor }),
    onFinished: (run) => harness?.flow.onRunFinished(run),
  });
  harness = new HarnessService({
    store: harnessStore,
    projects,
    queue: jobs.queue,
    jobStore: jobs.store,
    runs,
    git,
    host: deps.gitHost ?? new GhCli(home),
    run,
    effort: deps.effort ?? null,
    models: {},
    home,
    shellDenyPaths: deps.shellDenyPaths ?? [],
    gitIdentity: hostGitIdentity,
    sandboxBlocked: () => experiments.runBlockedReason(),
    ciPollMs: deps.ciPollMs ?? 30_000,
    ciTimeoutMs: deps.ciTimeoutMs ?? 30 * 60_000,
  });
  return { ...tools, recordEvents, jobs, harness, harnessStore, runs };
}
