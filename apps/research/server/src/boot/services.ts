import { join } from 'node:path';

import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';
import { type AutoGate, autoGate } from '@forgestead/agent-core/auto/pace.ts';
import { type RunClaude, runClaude } from '@forgestead/agent-core/claude/runner.ts';
import { isFinished, type Job } from '@forgestead/agent-core/jobs/schema.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { MaintainService } from '@forgestead/agent-core/maintain/service.ts';
import { supervised } from '@forgestead/agent-core/platform/run-mode.ts';
import type { RunningProgram } from '@forgestead/agent-core/platform/running-build.ts';
import { repeat } from '@forgestead/agent-core/platform/schedule.ts';

import { CHAT_KINDS, FINDING_MAX, SETUP_KINDS } from '../api/research.ts';
import { APP_NAME, SERVER_PACKAGE } from '../app-info.ts';
import { type AppConfig, ENV_KEYS } from '../config/config.ts';
import { BackupService } from '../db/backup.ts';
import type { ResearchDatabase } from '../db/open.ts';
import type { HarnessTaskRow } from '../db/schema.ts';
import { RecordEvents } from '../events/record-events.ts';
import { ExperimentService } from '../experiment/experiment-service.ts';
import type { HarnessContext } from '../harness/agent-run.ts';
import { AuditStore } from '../harness/audit-store.ts';
import { StudyClosing } from '../harness/closing.ts';
import { DecisionStore } from '../harness/decisions.ts';
import type { Executor } from '../harness/executor.ts';
import { lookupRecords, type RecordQuery } from '../harness/find-records.ts';
import { type GitOps, LocalGit } from '../harness/git.ts';
import { GhCli, type GitHost } from '../harness/github.ts';
import { hasGovernance, liveClaims } from '../harness/governance.ts';
import { HandoffStore, teamGuide } from '../harness/handoff.ts';
import { HarnessService } from '../harness/harness-service.ts';
import { MarkStore } from '../harness/mark-store.ts';
import { RecapService } from '../harness/recap.ts';
import { RoundStore } from '../harness/round-store.ts';
import { RunService } from '../harness/runs.ts';
import { HarnessStore } from '../harness/store.ts';
import { StudyMemory } from '../harness/study-memory.ts';
import { taskNotes } from '../harness/task-notes.ts';
import { JobService } from '../jobs/job-service.ts';
import { hostGitIdentity } from '../jobs/shell-git.ts';
import { MeasureGate } from '../machine/measure-gate.ts';
import { type Probe, probeMachine } from '../machine/probe.ts';
import { ServerService } from '../machine/servers.ts';
import { paperNote } from '../paper/paper-prompts.ts';
import { PaperService } from '../paper/paper-service.ts';
import { PaperStore } from '../paper/paper-store.ts';
import { folderPicker, type PickFolder } from '../project/pick-folder.ts';
import { ProjectService } from '../project/project-service.ts';
import { CommentLinks } from '../rebuttal/comment-links.ts';
import { RebuttalService } from '../rebuttal/rebuttal-service.ts';
import { RebuttalStore } from '../rebuttal/rebuttal-store.ts';
import { RecordService } from '../record/record-service.ts';
import type { Address, Work } from '../reference/address.ts';
import { CandidateService } from '../reference/candidate-service.ts';
import { type Downloaded, downloadPdf } from '../reference/download.ts';
import { excludeReferences } from '../reference/git-exclude.ts';
import { LiteratureRunService } from '../reference/literature-run.ts';
import { answerPapers, lookupPapers, type PaperQuery } from '../reference/paper-lookup.ts';
import { PaperTextService } from '../reference/paper-text.ts';
import { ReferenceService } from '../reference/reference-service.ts';
import { SetupFlow } from '../setup/setup-flow.ts';
import { SetupReviewer } from '../setup/setup-review.ts';
import { SetupStore } from '../setup/setup-store.ts';
import { SubmissionService } from '../submission/submission-service.ts';
import { SubmissionStore } from '../submission/submission-store.ts';
import type { ToolServices } from '../tools/research-tools.ts';
import { PaperWatchService } from '../watch/paper-watch.ts';
import { appProgram } from './program.ts';

/** 기동 때 한 번 조립하는 서비스 묶음. HTTP 라우트는 `http/app.ts` 가 이것으로 만든다. */
export interface Services extends ToolServices {
  readonly config: AppConfig;
  readonly recordEvents: RecordEvents;
  readonly jobs: JobService;
  readonly harness: HarnessService;
  readonly harnessStore: HarnessStore;
  readonly runs: RunService;
  /** 연구 닫기와 다시 열기. */
  readonly closing: StudyClosing;
  /** 「지난번 이후」. */
  readonly recap: RecapService;
  /** 결정 기록, 연구 지도, 일지, 시도. */
  readonly memory: StudyMemory;
  /** 원고 점검, 모의 심사, 투고본. */
  readonly paper: PaperService;
  /** 투고처, 양식 점검, 제출 파일, 투고 기록. */
  readonly submission: SubmissionService;
  readonly rebuttal: RebuttalService;
  readonly backup: BackupService;
  /** 실험을 돌릴 서버의 등록과 연결 확인. */
  readonly servers: ServerService;
  /** 「새 연구 시작하기」. */
  readonly setupFlow: SetupFlow;
  readonly setupReview: SetupReviewer;
  /** 새 논문 자동 검색. */
  readonly watch: PaperWatchService;
  /** 「선행연구 찾기」: 찾기, 추가, 분석, 비교를 잇는다. */
  readonly literature: LiteratureRunService;
  /** 상단바 렌치 버튼의 「플랫폼 관리」. */
  readonly maintain: MaintainService;
  readonly program: RunningProgram;
  /** 이 PC 의 폴더 선택 창. */
  readonly pickFolder: PickFolder;
  /** 재시작하면 끊기는 것의 수: 도는 작업, 도는 실험, 플랫폼 관리 요청. 줄 선 작업은 다시 뜬 뒤 돈다. */
  busy(): number;
  /** 앞 프로세스에서 끊긴 작업과 하네스 실행을 정리하고 작업 줄을 돌린다. */
  start(): void;
  /** 도는 작업을 중단하고 기다린다(줄 선 작업은 다음 기동에 돈다). */
  stop(): Promise<void>;
  /** 마지막에 알던 Claude 구독 사용률. 모르면 null. */
  readonly plan: () => PlanUsage | null;
  /** 통합 화면의 배분 */
  readonly pace: AutoGate;
}

/** 조립할 때 밖에서 넘기는 것(모두 시험이 바꾼다). */
export interface ServicesOptions {
  /** 실행기. 없으면 core `runClaude`(실행 파일은 `config.claudeExecutable`). */
  readonly runClaude?: RunClaude;
  readonly download?: (url: string) => Promise<Downloaded>;
  /** 주소(arXiv, DOI)의 서지 정보 묻기(시험이 바꾼다). 없으면 arXiv API, Crossref. */
  readonly lookup?: (address: Address) => Promise<Work>;
  /** 「선행연구 찾기」가 논문 사이에 쉬는 시간(시험이 줄인다). */
  readonly lookupPauseMs?: number;
  /** 폴더 선택 창(시험이 바꾼다). */
  readonly pickFolder?: PickFolder;
  readonly windows?: () => boolean;
  /** 이 PC 에 없는 샌드박스 도구(시험이 바꾼다). 없으면 PATH 를 본다. */
  readonly sandboxMissing?: () => readonly string[];
  /** 하네스의 git, GitHub, 실행 위치(시험이 바꾼다). */
  readonly git?: GitOps;
  readonly gitHost?: GitHost;
  readonly executor?: (setting: string) => Executor;
  /** 실험을 돌릴 PC 의 상태 재기(시험이 바꾼다). */
  readonly probe?: Probe;
  readonly runRetryMs?: number;
  readonly runSampleMs?: number;
  /** PR 검사를 다시 보는 간격과 상한(시험이 줄인다). */
  readonly ciPollMs?: number;
  readonly ciTimeoutMs?: number;
  /** 자동 진행이 보는 시각(시험이 바꾼다). */
  readonly now?: () => number;
  /** 통합 화면의 배분(시험이 바꾼다). 없으면 알림 폴더에서 읽는다. */
  readonly pace?: AutoGate;
  /** 지금 도는 프로그램(「재시작 적용」 판정). `main.ts` 가 가장 먼저 잡아 넘긴다. */
  readonly program?: RunningProgram;
  /** Claude 구독 사용률(기다리지 않는다). 없으면 모르는 것으로 본다. `main.ts` 가 core `knownPlan` 을 넘긴다. */
  readonly plan?: () => PlanUsage | null;
}

/** 검증을 통과해 반영된 작업의 제출 요약을 발견으로 남긴다(출처는 그 작업). 남기지 못해도 병합은 끝난 것이다. */
function recordMerged(records: RecordService, task: HarnessTaskRow): void {
  const text = (task.submission?.summary ?? '').trim() || task.title;
  try {
    records.addFinding(task.projectId, { text: text.slice(0, FINDING_MAX), sourceKind: 'TASK', sourceId: String(task.id) });
  } catch (e) {
    log.warn(`작업 #${task.id} 의 결과를 발견으로 남기지 못했습니다: ${(e as Error).message}`);
  }
}

/**
 * 대화나 계획이 끝났다. 대화가 남긴 할 일을 진행 에이전트에게 넘기고, 자동 진행 중이면 판정 기준이 확정된 주장의 실험은 묻지 않고
 * 시작한다(기준과 설정은 이미 사람이 승인했다). 나머지 실험은 전처럼 사람의 승인을 기다린다.
 */
function afterPlan(
  job: Job,
  s: { readonly jobs: JobService; readonly harness: HarnessService; readonly experiments: ExperimentService },
): void {
  const projectId = Number(job.scope);
  try {
    s.harness.onChatEnded(job);
    if (job.status !== 'DONE' || s.harness.loop.mode(projectId) !== 'ON') {
      return;
    }
    const planned = s.experiments
      .list(projectId)
      .filter((e) => e.status === 'PLANNED' && e.jobId === job.id && (e.claims ?? []).length > 0);
    for (const exp of planned) {
      void s.harness
        .criteria(projectId, exp.claims ?? [])
        .then((found) => (found.length > 0 ? void s.jobs.approve(exp.id) : undefined))
        .catch((e: unknown) => log.warn(`실험 ${exp.no} 을 저절로 시작하지 못했습니다: ${(e as Error).message}`));
    }
  } catch (e) {
    log.warn(`작업 ${job.id} 뒤 할 일을 넘기지 못했습니다: ${(e as Error).message}`);
  }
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
  let harness: HarnessService | null = null;
  let submission: SubmissionService | null = null;
  const candidates = new CandidateService(db, recordEvents, projects, references, {
    download: options.download ?? ((url) => downloadPdf(url)),
    ...(options.lookup === undefined ? {} : { lookup: options.lookup }),
    analyze: (ref, quiet) => {
      jobs?.analyze(ref, quiet);
    },
  });
  // 앞 실행이 「추가」 도중 끝났으면 그 후보를 대기로 되돌린다
  candidates.releaseStale();
  const harnessStore = new HarnessStore(db, recordEvents, options.now);
  const decisions = new DecisionStore(db, recordEvents, options.now);
  const findRecords = (projectId: number, query: RecordQuery) =>
    lookupRecords(
      {
        decisions: decisions.list(projectId),
        tasks: harnessStore.tasks(projectId, 10_000),
        report: (taskId) => harnessStore.reports(taskId).at(-1) ?? null,
        runs: harnessStore.runs(projectId, 10_000),
        experiments: experiments.list(projectId),
        findings: records.findings(projectId),
      },
      query,
    );
  const texts = new PaperTextService(db, recordEvents, projects, references);
  const paperRecords = (projectId: number, query: PaperQuery) =>
    lookupPapers(
      { root: projects.get(projectId).root, references: references.list(projectId), comparisons: records.comparisons(projectId) },
      query,
    );
  const findPapers = (projectId: number, query: PaperQuery) => answerPapers(texts, projectId, query, (q) => paperRecords(projectId, q));
  const tools: ToolServices = {
    texts,
    decisions,
    findRecords,
    projects,
    references,
    candidates,
    records,
    experiments,
    setup: new SetupStore(db, recordEvents, projects),
    handoffs: new HandoffStore(db, recordEvents, projects),
  };
  const marks = new MarkStore(db);
  const audits = new AuditStore(db, recordEvents);
  const papers = new PaperStore(db, recordEvents);
  const submissions = new SubmissionStore(db, recordEvents);
  const reviews = new RebuttalStore(db, recordEvents);
  const links = new CommentLinks(reviews, harnessStore);
  const noteUse = (projectId: number, use: string, model: string) =>
    submissions.noteUse(projectId, use, model, new Date(options.now?.() ?? Date.now()));
  const executable = config.claudeExecutable;
  const run: RunClaude = options.runClaude ?? ((request) => runClaude(request, executable === null ? {} : { executable }));
  // 샌드박스 셸이 플랫폼 알림 폴더(토큰이 든 세 제품의 알림)를 읽거나 고치지 못하게. 기본 자리(~/.forgestead)는
  // 비밀 자리 목록에도 있다. 홈 밖으로 바꿨을 때도 막으려고 설정값을 넣는다
  const shellDenyPaths = [config.peers.runDir];
  const gate = new MeasureGate();
  const probe = options.probe ?? probeMachine;
  const servers = new ServerService(db, probe);
  jobs = new JobService(db, tools, {
    run,
    gate,
    model: config.model,
    effort: config.effort,
    shellDenyPaths,
    noteUse,
    claims: async (projectId) => liveClaims((await harness?.governance(projectId))?.charter ?? []),
    criteria: async (projectId, claims) => {
      return (await harness?.criteria(projectId, claims)) ?? [];
    },
    teamNote: (projectId) => teamGuide(harnessStore, decisions.valid(projectId), projectId, hasGovernance(projects.get(projectId).root)),
  });
  const queued = jobs;
  const { queue } = queued;
  // 하네스의 작업 트리와 실행 로그를 두는 앱 홈
  const { home } = config;
  const git = options.git ?? new LocalGit();
  const host = options.gitHost ?? new GhCli(home);
  const setupFlow = new SetupFlow({ store: tools.setup, projects, jobs, git, host });
  const runs = new RunService({
    store: harnessStore,
    git,
    logDir: join(home, 'logs', 'runs'),
    gate,
    probe,
    ...(options.runRetryMs === undefined ? {} : { retryMs: options.runRetryMs }),
    ...(options.runSampleMs === undefined ? {} : { sampleMs: options.runSampleMs }),
    ...(options.executor === undefined ? {} : { executor: options.executor }),
    onFinished: (run) => harness?.flow.onRunFinished(run),
  });
  const context: HarnessContext = {
    store: harnessStore,
    projects,
    queue: jobs.queue,
    jobStore: jobs.store,
    runs,
    gate,
    git,
    host,
    run,
    effort: config.effort,
    models: {},
    home,
    shellDenyPaths,
    gitIdentity: hostGitIdentity,
    sandboxBlocked: () => experiments.runBlockedReason(),
    ciPollMs: options.ciPollMs ?? 30_000,
    ciTimeoutMs: options.ciTimeoutMs ?? 30 * 60_000,
    onMerged: (task) => {
      recordMerged(records, task);
      decisions.fromTask(task);
    },
    findPapers,
    quoteNote: (projectId, quotes) => texts.quoteNote(projectId, quotes),
    paperFiles: (projectId) => references.list(projectId).flatMap((r) => (r.file === null ? [] : [r.file])),
    findRecords,
    taskNotes: (task, snap) =>
      taskNotes({
        task,
        snap,
        verified: harnessStore.verifiedDigests(task.projectId),
        decisions: decisions.list(task.projectId),
        tasks: harnessStore.tasks(task.projectId, 10_000),
        report: (taskId) => harnessStore.reports(taskId).at(-1) ?? null,
        runs: harnessStore.runs(task.projectId, 10_000),
        papers: (claim) => (records.comparisons(task.projectId).length === 0 ? '' : paperRecords(task.projectId, { claim })),
      }),
    decisions,
    marks,
    paperNote: async (projectId) =>
      [
        paperNote(papers.passes(projectId, 'trace', 1)[0], papers.passes(projectId, 'review', 1)[0]),
        (await submission?.note(projectId)) ?? '',
        links.note(projectId),
      ]
        .filter((t) => t !== '')
        .join('\n'),
    comments: links,
    noteUse,
  };
  const pace = options.pace ?? autoGate('research', config.peers);
  harness = new HarnessService(context, tools.handoffs, new RoundStore(db, recordEvents), audits, pace, options.now);
  const ready = harness;
  const paper = new PaperService({
    c: context,
    store: papers,
    references: (projectId) => references.list(projectId),
    notify: (projectId, text) => ready.notifyManager(projectId, text),
    now: options.now,
  });
  submission = new SubmissionService({
    c: context,
    store: submissions,
    paper,
    papers,
    notify: (projectId, text) => ready.notifyManager(projectId, text),
    now: options.now,
  });
  const submitting = submission;
  const rebuttal = new RebuttalService({
    c: context,
    store: reviews,
    links,
    submissions,
    paper,
    papers,
    notify: (projectId, text) => ready.notifyManager(projectId, text),
    now: options.now,
  });
  const setupReview = new SetupReviewer(context, tools.setup);
  jobs.events.subscribe((m) => {
    if (m.type === 'job' && isFinished(m.job.status) && SETUP_KINDS.some((k) => k === m.job.kind)) {
      setupReview.after(Number(m.job.scope), m.job.id);
    }
    if (m.type === 'job' && isFinished(m.job.status) && (m.job.kind === 'EXP_PLAN' || CHAT_KINDS.some((k) => k === m.job.kind))) {
      afterPlan(m.job, { jobs: queued, harness: ready, experiments });
    }
  });
  const program = options.program ?? appProgram();
  const maintain = new MaintainService({
    db,
    run,
    appName: APP_NAME,
    serverPackage: SERVER_PACKAGE,
    home,
    repoDir: config.maintainRepoDir,
    repoEnvKey: ENV_KEYS.maintainRepoDir,
    port: config.port,
    model: config.model,
    effort: config.effort,
    program,
    supervised: supervised(config.runMode),
    denyReadDirs: shellDenyPaths,
    limitedUntil: () => queue.status().pausedUntil,
    onLimit: (until, reason) => queue.pause(until, reason),
  });
  const watch = new PaperWatchService(db, recordEvents, projects, candidates, jobs);
  const literature = new LiteratureRunService(db, recordEvents, { projects, references, candidates, jobs }, options.lookupPauseMs);
  const closing = new StudyClosing({
    projects,
    store: harnessStore,
    harness,
    paper,
    submission,
    rebuttal,
    setupReview,
    runs,
    jobs,
    literature,
  });
  const memory = new StudyMemory({
    store: harnessStore,
    harness,
    decisions,
    marks,
    audits,
    papers,
    submissions,
    experiments,
    records,
    references,
    projects,
  });
  const backup = new BackupService(database.sqlite, config.backupDir ?? join(home, 'backups'), options.now);
  const recap = new RecapService({
    store: harnessStore,
    marks,
    visits: audits,
    harness,
    experiments,
    records,
    references,
    now: options.now ?? Date.now,
  });
  let stopWatch = () => {};
  let stopLoop = () => {};
  let stopPace = () => {};
  let stopBackup = () => {};
  const services = {
    ...tools,
    config,
    recordEvents,
    jobs,
    harness,
    harnessStore,
    memory,
    paper,
    submission: submitting,
    rebuttal,
    backup,
    runs,
    closing,
    recap,
    servers,
    setupFlow,
    setupReview,
    watch,
    literature,
    maintain,
    program,
  };
  return {
    ...services,
    pickFolder: options.pickFolder ?? folderPicker(),
    plan: options.plan ?? (() => null),
    pace,
    busy: () => queue.runningCount() + runs.activeCount + (maintain.busy() ? 1 : 0),
    start() {
      services.maintain.start();
      // 이 기능이 없던 버전에서 등록한 연구도 논문 파일을 git 에서 제외한다
      for (const p of projects.list()) {
        if (!p.missing) {
          excludeReferences(p.root);
        }
      }
      // 끊긴 작업은 닫고(기록 상태도 맞춘다) 줄을 돌린다
      const closed = services.jobs.start();
      services.literature.resume();
      texts.start();
      // 연구 하네스: 끊긴 작업과 실험 실행을 정리하고, PR 을 올린 작업은 병합 기다리기를 다시 한다
      services.harness.recover();
      for (const { id } of projects.list().filter((p) => p.closed === null)) {
        services.paper.recover(id);
        services.submission.recover(id);
        services.rebuttal.recover(id);
        services.setupReview.recover(id);
      }
      if (closed.length > 0) {
        log.warn(`앞 실행에서 끝나지 않은 작업 ${closed.length}개를 닫았습니다.`);
      }
      const moved = decisions.backfill();
      if (moved > 0) {
        log.info(`앞서 정한 승인 ${moved}개를 결정 기록으로 옮겼습니다.`);
      }
      stopPace = pace.watch(() => services.harness.loop.tick());
      stopBackup = repeat('기록 백업', () => backup.tick(), { initialDelayMs: 5 * 60_000, delayMs: 60 * 60_000 });
      stopLoop = repeat(
        '자동 진행',
        async () => {
          services.harness.loop.tick();
          // 배분이 막은 동안에는 점검과 심사 같은 새 자동 작업도 시작하지 않는다. 풀리면 다음 확인 때 이어 간다
          if (pace.hold() !== null) {
            return;
          }
          await services.harness.audits.tick();
          await services.paper.tick();
          await services.submission.tick();
          services.rebuttal.tick();
        },
        { initialDelayMs: 60_000, delayMs: 60_000 },
      );
      stopWatch = repeat('새 논문 자동 검색', () => (pace.hold() === null ? watch.tick() : undefined), {
        initialDelayMs: 10_000,
        delayMs: 60_000,
      });
    },
    async stop() {
      stopPace();
      stopWatch();
      stopLoop();
      stopBackup();
      services.literature.close();
      services.harness.close();
      services.paper.close();
      services.submission.close();
      services.rebuttal.close();
      services.setupReview.close();
      await Promise.all([services.jobs.close(), services.maintain.close(), texts.stop()]);
    },
  };
}
