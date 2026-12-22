import { join } from 'node:path';

import { type RunClaude, runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { log } from '@forgestead/agent-core/log.ts';

import type { AppConfig } from '../config/config.ts';
import type { ResearchDatabase } from '../db/open.ts';
import { RecordEvents } from '../events/record-events.ts';
import { ExperimentService } from '../experiment/experiment-service.ts';
import type { Executor } from '../harness/executor.ts';
import { type GitOps, LocalGit } from '../harness/git.ts';
import { GhCli, type GitHost } from '../harness/github.ts';
import { HarnessService } from '../harness/harness-service.ts';
import { RunService } from '../harness/runs.ts';
import { HarnessStore } from '../harness/store.ts';
import { JobService } from '../jobs/job-service.ts';
import { hostGitIdentity } from '../jobs/shell-git.ts';
import { ProjectService } from '../project/project-service.ts';
import { RecordService } from '../record/record-service.ts';
import type { Address, Work } from '../reference/address.ts';
import { CandidateService } from '../reference/candidate-service.ts';
import { type Downloaded, downloadPdf } from '../reference/download.ts';
import { ReferenceService } from '../reference/reference-service.ts';
import type { ToolServices } from '../tools/research-tools.ts';

/** 기동 때 한 번 조립하는 서비스 묶음. HTTP 라우트는 `http/app.ts` 가 이것으로 만든다. */
export interface Services extends ToolServices {
  readonly config: AppConfig;
  readonly recordEvents: RecordEvents;
  readonly jobs: JobService;
  readonly harness: HarnessService;
  readonly harnessStore: HarnessStore;
  readonly runs: RunService;
  /** 앞 프로세스에서 끊긴 작업과 하네스 실행을 정리하고 작업 줄을 돌린다. */
  start(): void;
  /** 도는 작업을 중단하고 기다린다(줄 선 작업은 다음 기동에 돈다). */
  stop(): Promise<void>;
}

/** 조립할 때 밖에서 넘기는 것(모두 시험이 바꾼다). */
export interface ServicesOptions {
  /** 실행기. 없으면 core `runClaude`(실행 파일은 `config.claudeExecutable`). */
  readonly runClaude?: RunClaude;
  readonly download?: (url: string) => Promise<Downloaded>;
  /** 주소(arXiv, DOI)의 서지 정보 묻기(시험이 바꾼다). 없으면 arXiv API, Crossref. */
  readonly lookup?: (address: Address) => Promise<Work>;
  readonly windows?: () => boolean;
  /** 이 PC 에 없는 샌드박스 도구(시험이 바꾼다). 없으면 PATH 를 본다. */
  readonly sandboxMissing?: () => readonly string[];
  /** 하네스의 git, GitHub, 실행 위치(시험이 바꾼다). */
  readonly git?: GitOps;
  readonly gitHost?: GitHost;
  readonly executor?: (setting: string) => Executor;
  /** PR 검사를 다시 보는 간격과 상한(시험이 줄인다). */
  readonly ciPollMs?: number;
  readonly ciTimeoutMs?: number;
}

/** 조립 한 곳: 서비스를 만들고 서로 잇는다. `config.port` 는 실제로 연 포트여야 한다. */
export function createServices(config: AppConfig, database: ResearchDatabase, options: ServicesOptions = {}): Services {
  const db = database.db;
  const recordEvents = new RecordEvents();
  const projects = new ProjectService(db, recordEvents);
  const references = new ReferenceService(db, recordEvents, projects);
  const records = new RecordService(db, recordEvents, projects, references);
  const experiments = new ExperimentService(db, recordEvents, projects, {
    ...(options.windows === undefined ? {} : { windows: options.windows }),
    ...(options.sandboxMissing === undefined ? {} : { sandboxMissing: options.sandboxMissing }),
  });
  // 후보 「추가」로 받은 PDF 의 분석 접수는 작업 서비스가 한다(만든 뒤에 잇는다)
  let jobs: JobService | null = null;
  const candidates = new CandidateService(db, recordEvents, projects, references, {
    download: options.download ?? ((url) => downloadPdf(url)),
    ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
    analyze: (ref) => {
      jobs?.analyze(ref);
    },
  });
  // 앞 실행이 「추가」 도중 끝났으면 그 후보를 대기로 되돌린다
  candidates.releaseStale();
  const tools: ToolServices = { projects, references, candidates, records, experiments };
  const executable = config.claudeExecutable;
  const run: RunClaude = options.runClaude ?? ((request) => runClaude(request, executable === null ? {} : { executable }));
  // 샌드박스 셸이 플랫폼 알림 폴더(토큰이 든 세 제품의 알림)를 읽거나 고치지 못하게. 기본 자리(~/.forgestead)는
  // 비밀 자리 목록에도 있다. 홈 밖으로 바꿨을 때도 막으려고 설정값을 넣는다
  const shellDenyPaths = [config.peers.runDir];
  jobs = new JobService(db, tools, {
    run,
    model: config.model,
    effort: config.effort,
    shellDenyPaths,
  });
  // 하네스의 작업 트리와 실행 로그를 두는 앱 홈
  const { home } = config;
  const harnessStore = new HarnessStore(db, recordEvents);
  const git = options.git ?? new LocalGit();
  let harness: HarnessService | null = null;
  const runs = new RunService({
    store: harnessStore,
    git,
    logDir: join(home, 'logs', 'runs'),
    ...(options.executor === undefined ? {} : { executor: options.executor }),
    onFinished: (run) => harness?.flow.onRunFinished(run),
  });
  harness = new HarnessService({
    store: harnessStore,
    projects,
    queue: jobs.queue,
    jobStore: jobs.store,
    runs,
    git,
    host: options.gitHost ?? new GhCli(home),
    run,
    effort: config.effort,
    models: {},
    home,
    shellDenyPaths,
    gitIdentity: hostGitIdentity,
    sandboxBlocked: () => experiments.runBlockedReason(),
    ciPollMs: options.ciPollMs ?? 30_000,
    ciTimeoutMs: options.ciTimeoutMs ?? 30 * 60_000,
  });
  const services = { ...tools, config, recordEvents, jobs, harness, harnessStore, runs };
  return {
    ...services,
    start() {
      // 끊긴 작업은 닫고(기록 상태도 맞춘다) 줄을 돌린다
      const closed = services.jobs.start();
      // 연구 하네스: 끊긴 작업과 실험 실행을 정리하고, PR 을 올린 작업은 병합 기다리기를 다시 한다
      services.harness.recover();
      if (closed.length > 0) {
        log.warn(`앞 실행에서 끝나지 않은 작업 ${closed.length}개를 닫았습니다.`);
      }
    },
    stop: () => services.jobs.close(),
  };
}
