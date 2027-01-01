import { resolve } from 'node:path';

import { AutoLimit } from '@forgestead/agent-core/auto/limits.ts';
import { autoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { EnvMap } from '@forgestead/agent-core/config/env.ts';
import { peerRoutes } from '@forgestead/agent-core/http/peer-routes.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { supervised } from '@forgestead/agent-core/platform/run-mode.ts';
import type { RunningProgram } from '@forgestead/agent-core/platform/running-build.ts';
import { repeat } from '@forgestead/agent-core/platform/schedule.ts';
import type { Hono } from 'hono';

import { ClaudeSdkAgent } from '../agent/claude/sdk-agent.ts';
import { ImageAttachments } from '../attach/images.ts';
import type { AppConfig } from '../config/config.ts';
import { Context7Switch } from '../config/context7.ts';
import { GitHubSwitch } from '../config/github-connection.ts';
import { devSelf } from '../config/peers.ts';
import type { AppDatabase } from '../db/open.ts';
import { agentSettingsRoutes } from '../http/agent-settings-routes.ts';
import { bundleRoutes } from '../http/bundle-routes.ts';
import { doctorRoutes } from '../http/doctor-routes.ts';
import { githubConnectionRoutes } from '../http/github-connection-routes.ts';
import { issueRoutes } from '../http/issue-routes.ts';
import { issueSettingsRoutes } from '../http/issue-settings-routes.ts';
import { maintainRoutes } from '../http/maintain-routes.ts';
import { context7Routes, mcpRoutes } from '../http/mcp-routes.ts';
import { notificationRoutes } from '../http/notification-routes.ts';
import { planRoutes } from '../http/plan-routes.ts';
import { platformRoutes } from '../http/platform-routes.ts';
import { researchRoutes } from '../http/research-routes.ts';
import { routineRoutes } from '../http/routine-routes.ts';
import { shellRoutes } from '../http/shell-routes.ts';
import { skillRoutes } from '../http/skill-routes.ts';
import { usageRoutes } from '../http/usage-routes.ts';
import { watchRoutes } from '../http/watch-routes.ts';
import { workspaceRoutes } from '../http/workspace-routes.ts';
import { IssueAgentService } from '../issue/agent-service.ts';
import { issueAutomation, prReviewWanted } from '../issue/automation.ts';
import { mergePolicyLog } from '../issue/automation-notes.ts';
import { GitHubConnection } from '../issue/connection.ts';
import { conventionDrafts } from '../issue/conventions.ts';
import { DocLookup } from '../issue/doc-lookup.ts';
import { isWebAddress } from '../issue/doc-paths.ts';
import { IssueDocs } from '../issue/docs.ts';
import { IssueEventBus } from '../issue/event-bus.ts';
import { IssueGate } from '../issue/gate.ts';
import { findProjectChecks } from '../issue/gate-view.ts';
import { GitRunner } from '../issue/git-runner.ts';
import { GitHubClient } from '../issue/github-client.ts';
import { SessionMessageStore } from '../issue/message-store.ts';
import { IssueNotifier } from '../issue/notifier.ts';
import { IssueProjects } from '../issue/projects.ts';
import { IssuePrompts } from '../issue/prompts.ts';
import { automationReadiness } from '../issue/readiness.ts';
import { IssueReferences } from '../issue/references.ts';
import { PrReviewStore } from '../issue/review-store.ts';
import { IssueScheduler } from '../issue/scheduler.ts';
import { IssueSessionStore, sessionView } from '../issue/session-store.ts';
import { automationStats } from '../issue/stats.ts';
import { VerifyService } from '../issue/verify.ts';
import { WebDocs } from '../issue/web-docs.ts';
import { locateRepo } from '../maintain/commands.ts';
import { MaintainService } from '../maintain/service.ts';
import { MaintainStore } from '../maintain/store.ts';
import { CONTEXT7, Context7 } from '../mcp/context7.ts';
import { McpService } from '../mcp/mcp-service.ts';
import { McpServerStore } from '../mcp/mcp-store.ts';
import { Notifications } from '../notify/notifications.ts';
import { AlertService } from '../ops/alerts.ts';
import { Doctor } from '../ops/doctor.ts';
import { blockedReadRoots, readScopeOverlaps, type WorkPlace } from '../ops/doctor-checks.ts';
import { PlanService } from '../plan/service.ts';
import { KEY_PLAN_LIMITS, PlanStore } from '../plan/store.ts';
import { ResearchJobStore } from '../research/job-store.ts';
import { ResearchScheduler } from '../research/scheduler.ts';
import { ResearchService } from '../research/service.ts';
import { RoutineService } from '../routine/routine-service.ts';
import { RoutineStore } from '../routine/routine-store.ts';
import { agentSettings } from '../setting/agent-settings.ts';
import { Settings } from '../setting/settings.ts';
import { shellHarness } from '../shell/harness.ts';
import { shellSearch } from '../shell/search.ts';
import { shellStatus } from '../shell/status.ts';
import { appliesTo } from '../skill/skill.ts';
import { SkillService } from '../skill/skill-service.ts';
import { SkillStore } from '../skill/skill-store.ts';
import type { StatusSources } from '../system/status.ts';
import { UsageLog } from '../usage/usage-log.ts';
import { UsageService } from '../usage/usage-service.ts';
import { WatchService } from '../watch/service.ts';
import { CandidateStore } from '../watch/store.ts';
import { WorkspaceApprovals } from '../workspace/approvals.ts';
import { WorkspaceCheckpoints } from '../workspace/checkpoints.ts';
import { WorkspaceService } from '../workspace/service.ts';
import { WorkspaceStore } from '../workspace/store.ts';

/** 기동 때 한 번 조립하는 기능 모듈 묶음. */
export interface Services {
  /** `createHandler` 에 넘길 라우트. */
  readonly routes: readonly ((app: Hono) => void)[];
  readonly status: StatusSources;
  /** 기동 정리(작업 중이던 세션 닫기)와 주기 작업 시작. */
  start(): Promise<void>;
  /** 주기 작업을 멈춘다(돌고 있는 세션은 건드리지 않는다). */
  stop(): void;
}

/** 조립할 때 밖에서 넘기는 것. */
export interface ServicesOptions {
  /** 프로세스 시작 직후 `main.ts` 가 만든 이 프로그램(「재시작 적용」 판정). 없으면 플랫폼 관리가 만들 때 만든다(시험·스모크). */
  readonly program?: RunningProgram;
  /** 설정을 읽은 OS 환경변수(화면에서 못 바꾸는 값을 가린다). 기본 `process.env`. */
  readonly osEnv?: EnvMap;
}

/**
 * 기능 모듈을 조립한다. **어댑터(`agent/claude/*`)를 고르는 곳은 여기뿐이다** — 기능 코드는 포트(`CodingAgent`)만 안다.
 * `config.port` 는 실제로 연 포트여야 한다(세션 환경·알림 글의 화면 주소에 쓴다).
 */
export function createServices(given: AppConfig, database: AppDatabase, options: ServicesOptions = {}): Services {
  // GitHub 토큰과 이슈 에이전트 스위치는 화면에서 바뀐다. 아래의 모든 부품이 이 두 객체에서 지금 값을 읽는다
  const values = new GitHubSwitch(given, options.osEnv);
  const config: AppConfig = { ...given, github: values.github, issue: values.issue };
  const db = database.db;
  const settings = new Settings(db);
  const usage = new UsageLog(db);
  // 사용량 화면(/api/usage): 집계·구독 사용률·한도 용량 학습. 한도에 걸리면 용량을 배우므로 첫 실행 전에 만든다
  const usageService = new UsageService({
    config: config.usage,
    log: usage,
    settings,
    // 로그인 파일이 없을 때(macOS 는 키체인)만 부른다. 엔진은 아래에서 만든다
    claudeLimits: () => agent.planLimits(),
  });
  const notifications = new Notifications(db);
  const alerts = new AlertService(notifications);
  const agentConfig = agentSettings(settings, config.agent);
  // 플랫폼 스킬: 엔진이 실행마다 단계에 맞는 안내를 시스템 프롬프트에 붙인다. 긴 본문은 작업 디렉터리 아래 skills/ 의 파일로
  const skillsDir = resolve(config.home, config.issue.workDir, 'skills');
  const skills = new SkillService(new SkillStore(db), settings, skillsDir);
  // 사용자 정의 MCP 서버: 엔진이 실행마다 고른 서버(작업 공간) 또는 사용 중인 서버 전부(그 밖)를 싣는다
  const mcp = new McpService(new McpServerStore(db), config.mcp);
  // 기본 제공 MCP 서버 Context7: 이슈의 설계와 수정에만 싣는다(DocLookup)
  const context7 = new Context7({
    values: new Context7Switch(config.home, config.context7, options.osEnv),
    settings,
    mcpEnabled: config.mcp.enabled,
    registered: () => mcp.list().some((s) => s.name === CONTEXT7),
  });
  const agent = new ClaudeSdkAgent({
    config: config.agent,
    settings: agentConfig,
    usage,
    port: config.port,
    skillNote: (stage, extra, cwd) => skills.noteFor(stage, extra, cwd),
    mcpFor: (picked) => mcp.forSession(picked),
    // 세션의 읽기 범위(3.8.2): 스킬 파일은 작업 폴더 밖이어도 읽게 열고, 플랫폼 알림 폴더(토큰)는 모든 세션이 못 읽게 막는다
    skillsDir,
    runDir: config.peers.runDir,
  });

  // ── 이슈 에이전트
  const github = new GitHubClient(config.github);
  // 작업 디렉터리는 홈 기준(실행한 폴더가 아니라) — `--check` 처럼 홈이 다른 폴더여도 그 안에 만든다
  const git = new GitRunner({ workDir: resolve(config.home, config.issue.workDir), issue: config.issue, github: config.github });
  const sessions = new IssueSessionStore(db);
  // PR 리뷰 기록(pr_review): 리뷰 회차마다 한 행 — 세션 상세의 리뷰 절, 「이미 리뷰한 head」 판정
  const reviews = new PrReviewStore(db);
  const messages = new SessionMessageStore(db);
  const events = new IssueEventBus(db);
  const projects = new IssueProjects(config.issue, github, settings, sessions);
  const refs = new IssueReferences({ github, git, events, projects });
  const webDocs = new WebDocs({ root: resolve(config.home, config.issue.workDir, 'web-docs') });
  const docs = new IssueDocs({
    root: resolve(config.home, config.issue.workDir, 'doc-index'),
    paths: (p) => projects.docPaths(p),
    web: webDocs,
    events,
  });
  const lookup = new DocLookup({ context7, allowed: (p) => projects.docLookup(p), events });
  const prompts = new IssuePrompts(
    config.issue,
    (id) => refs.referenceNote(id) + docs.note(id),
    (p) => projects.conventions(p),
  );
  const notifier = new IssueNotifier({ notifications, alerts, usage });
  // 설정 → 이슈 자동화(PR 전 두 확인의 자동 통과, PR 뒤 자동화, PR 리뷰 수준)
  const automation = issueAutomation(settings);
  // 자동 병합 관문을 약하게 만든 변경(모드 → 켬·숫자 올림·위험 경로 뺌·재개·프로젝트의 브랜치/검사 명령/배포 자동 병합):
  // 정책 시각을 올리고 알림함에 남긴다. 프로젝트 설정은 어디서 바뀌든(화면·명령·구성 묶음·자동 감지) 여기로 온다
  const mergePolicy = mergePolicyLog({ automation, notifications });
  projects.setOnPolicyChange((changes, via) => mergePolicy.projectsChanged(changes, via));
  // PR 리뷰 규칙 스킬을 고치거나 지우면(화면·구성 묶음) 리뷰가 덜 짚을 수 있다 — 같은 기록으로
  skills.setOnReviewRulesChange((what) => mergePolicy.weakened(what, '/settings#s=skills'));
  agentConfig.setOnReviewWeakened((what) => mergePolicy.weakened(what, '/settings#s=agent'));
  // PR 리뷰가 실제로 도는가: 이슈 에이전트를 켰고(ISSUE_ENABLED) PR 을 만들고(ISSUE_CREATE_PR) PR 뒤 자동화를 켰고 리뷰 수준이 off 가 아니다
  // — 설치 점검의 리뷰 항목이 읽는다
  const reviewWanted = (): boolean => prReviewWanted(config.issue, automation);
  // 검사 명령: 설정 → 대상 프로젝트의 「검사 명령」이 `.env` 의 ISSUE_VERIFY_COMMANDS 보다 먼저
  const verifier = new VerifyService(config.issue.verify, { projectCommand: (p) => projects.verifyCommand(p) });
  const gate = new IssueGate({
    git,
    events,
    on: (p) => projects.checkGate(p),
    command: (p) => verifier.configuredCommand(p),
    fileChecks: (dir, files, aborted) => verifier.fileChecks(dir, files, aborted),
    timeoutMs: config.issue.verify.commandTimeoutMs,
  });
  const issues = new IssueAgentService({
    config: config.issue,
    port: config.port,
    github,
    git,
    agent,
    sessions,
    reviews,
    messages,
    events,
    verifier,
    gate,
    refs,
    docs,
    lookup,
    projects,
    notifier,
    prompts,
    usage,
    models: () => agentConfig.models(),
    alerts,
    automation,
    // PR 리뷰의 맞춤 규칙(스킬 단계 `review` 를 고른 스킬의 본문)
    reviewRules: (dir) => skills.rulesFor(dir),
  });
  const issueScheduler = new IssueScheduler(issues, config.issue);

  // ── 질의·루틴: 이슈 에이전트의 GitHub 연결·저장소 준비·이벤트 버스를 함께 쓴다
  const research = new ResearchService({
    config: config.research,
    issue: config.issue,
    jobs: new ResearchJobStore(db),
    agent,
    git,
    github,
    projects,
    events,
    models: () => agentConfig.models(),
    usage,
    notifications,
    // 첨부는 작업 디렉터리 아래(저장소 밖)
    attachments: new ImageAttachments(resolve(config.home, config.issue.workDir, 'research-attach')),
    onPlanDraft: () => void plans.tick(),
  });
  // ── 통합 화면의 배분: 막는 동안에는 계획의 다음 이슈와 루틴을 스스로 시작하지 않는다
  const pace = autoGate('dev', config.peers);
  // ── 계획: 목표를 조사로 이슈로 나누고, 승인하면 이슈 에이전트가 하나씩 진행한다
  const planStore = new PlanStore(db);
  const limit = new AutoLimit({
    read: () => settings.get(KEY_PLAN_LIMITS),
    write: (v) => settings.set(KEY_PLAN_LIMITS, v),
    startedSince: (at) => planStore.startedSince(at),
    unit: '개',
  });
  const plans = new PlanService({ store: planStore, research, issues, sessions, github, projects, notifications, pace, limit });
  let stopPlans: (() => void) | null = null;
  let stopPace: (() => void) | null = null;
  // ── 배포와 점검: 병합 뒤의 결과를 확인하고, 고칠 것을 이슈 후보로 모은다
  const watch = new WatchService({ store: new CandidateStore(db), issues, sessions, github, projects, notifications });
  let stopWatch: (() => void) | null = null;
  const routines = new RoutineService(new RoutineStore(db), research, notifications, pace);

  // ── 작업 공간: 사용자가 등록한 폴더에서 바로 일한다(저장소·GitHub 불필요). 이벤트 버스만 함께 쓴다.
  const workspaceStore = new WorkspaceStore(db);
  const workspaces = new WorkspaceService({
    config: config.workspace,
    store: workspaceStore,
    agent,
    events,
    notifications,
    approvals: new WorkspaceApprovals(),
    // 되돌리기 지점(폴더 사본)은 작업 디렉터리 아래(저장소 밖)
    checkpoints: new WorkspaceCheckpoints(resolve(config.home, config.issue.workDir, 'workspace-ckpt')),
    attachments: new ImageAttachments(resolve(config.home, config.issue.workDir, 'workspace-attach')),
    models: () => agentConfig.models(),
    usage,
    checkTimeoutMs: config.issue.verify.commandTimeoutMs,
    // 작업 공간마다 고르는 MCP 서버·플랫폼 스킬. auto = 적용 단계가 「작업 공간」이라 모든 작업 공간에 실리는 스킬
    catalog: {
      mcpServers: () => mcp.choices(),
      mcpNames: () => mcp.serverNames(),
      skills: () =>
        skills.list().map((s) => ({ name: s.name, description: s.description, auto: s.stacks === null && appliesTo(s, 'workspace') })),
    },
  });

  const researchScheduler = new ResearchScheduler(research, routines, [workspaces]);

  // ── 플랫폼 관리: 이 플랫폼의 소스 저장소에서 도는 세션(실행 파일만 받은 설치에서는 꺼진다)
  const maintain = new MaintainService({
    config: config.maintain,
    home: config.home,
    port: config.port,
    store: new MaintainStore(db),
    agent,
    events,
    notifications,
    models: () => agentConfig.models(),
    usage,
    supervised: supervised(config.runMode),
    // 세션이 저장소 밖에서 쓸 수 있는 유일한 자리(스킬 본문 같은 임시 파일)
    scratchDir: resolve(config.home, config.issue.workDir, 'maintain-tmp'),
    ...(options.program === undefined ? {} : { program: options.program }),
  });

  // 세션의 작업 자리가 세션이 읽지 못하는 폴더(~/.forgestead·FORGESTEAD_RUN_DIR) 안이면 세션이 자기 작업 폴더를 못 읽는다 —
  // 기동 때 알리고(아래), 설치 점검의 「세션 읽기 범위」 항목으로도 보인다(3.8.2, PR #46 검수)
  const maintainRepo = locateRepo(config.maintain, config.home).repo;
  const workPlaces = (): WorkPlace[] => [
    { name: '홈', path: config.home },
    { name: '작업 디렉터리', path: resolve(config.home, config.issue.workDir || 'work') },
    ...(maintainRepo === null ? [] : [{ name: '플랫폼 관리 저장소', path: maintainRepo }]),
    ...workspaceStore.workspaces().map((w) => ({ name: `코드 폴더 「${w.name}」`, path: w.path })),
  ];
  for (const hit of readScopeOverlaps(workPlaces(), blockedReadRoots(config.peers.runDir))) {
    log.warn(
      `${hit.name}(${hit.path}) 가 Claude 세션이 읽지 못하는 폴더(~/.forgestead 또는 FORGESTEAD_RUN_DIR) 안입니다 — 그 자리의 세션은 작업 폴더를 읽지 못합니다. 그 밖으로 옮기세요.`,
    );
  }

  // ── 설치 점검(/api/system/doctor): 토큰 없음, 60초 캐시. 새 외부 의존(도구·서버)을 더하면 ops/doctor.ts 에 항목을 더한다
  const doctor = new Doctor({
    home: config.home,
    issue: config.issue,
    github: config.github,
    githubClient: github,
    projects: () => projects.projects(),
    // PR 을 만들지 않으면(ISSUE_CREATE_PR=false) PR 뒤 자동화도 돌지 않는다
    prAutomation: () => config.issue.createPr && automation.prAutomation(),
    // 설치 점검의 PR 리뷰 항목: 리뷰를 쓰는 설정일 때만 `/code-review` 를 잰다(아니면 Claude Code 를 띄우지 않는다)
    reviewWanted,
    agent,
    database,
    credentialsFile: config.usage.credentialsFile,
    workPlaces,
    runDir: config.peers.runDir,
  });

  // ── 설정 → GitHub 연결: 재시작 없이 토큰을 바꾸고 이슈 에이전트를 켜고 끈다
  const connection = new GitHubConnection({
    values,
    client: (c) => new GitHubClient(c),
    working: () => issues.working() || research.busy(),
    start: async () => {
      await issues.start();
      research.start();
      issueScheduler.start();
    },
    stop: () => issueScheduler.stop(),
    changed: () => {
      projects.forget();
      doctor.forget();
    },
  });

  return {
    routes: [
      githubConnectionRoutes(connection),
      issueRoutes({ service: issues, events, usage }),
      // 설정 → 대상 프로젝트의 프로젝트 설정 칸·「이슈 자동화」 구획(이슈 에이전트가 꺼져 있어도 저장은 된다)
      issueSettingsRoutes({
        projects,
        findChecks: (path) => findProjectChecks({ git, projects }, path),
        webDocs: async (path, refresh) => {
          const urls = projects.docPaths(path).filter(isWebAddress);
          if (refresh) {
            await webDocs.keepOnly(projects.webDocAddresses());
          }
          return { pages: await (refresh ? webDocs.refresh(urls) : webDocs.view(urls)) };
        },
        conventions: conventionDrafts({ research, projects }),
        automation,
        verify: verifier,
        enabled: () => config.issue.enabled,
        createPr: config.issue.createPr,
        policy: mergePolicy,
        stats: (days) => automationStats(db, days, new Date()),
        readiness: () => automationReadiness(db, new Date()),
      }),
      researchRoutes(research),
      routineRoutes(routines),
      planRoutes(plans),
      watchRoutes(watch),
      workspaceRoutes(workspaces),
      skillRoutes(skills),
      mcpRoutes(mcp),
      context7Routes(context7),
      notificationRoutes(notifications),
      doctorRoutes(doctor),
      usageRoutes(usageService),
      // 연동 카드: 포트의 상태·연결 시험(코딩 에이전트)
      platformRoutes({ agent, models: () => agentConfig.models() }),
      maintainRoutes(maintain),
      agentSettingsRoutes(agentConfig),
      // 구성 묶음: 계정·토큰은 넣지 않는다. MCP 서버는 저장 검증을 그대로 타 비밀 헤더가 든 묶음은 거부된다
      bundleRoutes({ skills, mcp, routines, agent: agentConfig, projects }),
      // 상단바의 플랫폼 전환 메뉴: GET /api/platforms(세 제품의 상태), GET /api/platforms/self(자기 소개 — 꺼 두면 404).
      // 연동 카드의 GET /api/platform 과는 다른 경로다. 알림 파일 쓰기(announcePlatform)는 요청을 받기 시작한 뒤 main.ts 가 한다
      (app) => peerRoutes(app, { self: devSelf(config), opts: config.peers }),
      // 통합 틀이 읽는 소개서, 상태, 검색, 스킬과 MCP 의 목록
      shellRoutes(
        config.version,
        () => {
          const spaces = workspaces.overview();
          return shellStatus({
            hold: pace.hold(),
            limit: usage.limitInfo(),
            sessions: issues.enabled() ? issues.recentLight(200).map(sessionView) : [],
            busyIds: issues.busySessionIds(),
            asks: research.overview(80).threads,
            plans: plans.open(),
            candidates: watch.overview().candidates,
            workspaces: spaces.enabled ? spaces.workspaces : [],
            talks: workspaces.recent(50),
            maintain: maintain.overview(5),
            inbox: notifications.recent(),
            plan: usageService.knownPlan(),
          });
        },
        (q) => shellSearch(db, { issues: issues.enabled(), research: research.enabled, workspaces: workspaces.enabled }, q),
        () => shellHarness(skills.list(), mcp.choices()),
      ),
    ],
    status: {
      // 작업 중인 세션 수. 0 이 아니면 재시작을 막는다. 작업 공간은 줄 선 요청도 센다
      busy: () => issues.busySessionIds().length + (research.busy() ? 1 : 0) + workspaces.busy() + (maintain.busy() ? 1 : 0),
      // 첫 실행 길잡이(Java 와 같은 글)
      setup: () => (config.issue.enabled ? [] : ['GitHub 연결(이슈 에이전트, 조사)']),
      db: () => 'embedded',
    },
    async start() {
      skills.start();
      await issues.start();
      research.start();
      workspaces.start();
      maintain.start();
      issueScheduler.start();
      researchScheduler.start();
      stopPace ??= pace.watch(() => void plans.tick());
      stopPlans ??= repeat('계획', () => plans.tick(), { initialDelayMs: 20_000, delayMs: 60_000 });
      stopWatch ??= repeat('배포와 점검', () => watch.tick(), { initialDelayMs: 40_000, delayMs: 60_000 });
      // 시작 알림: 알림함에 「Dev Agent 시작됨」
      alerts.ready();
    },
    stop() {
      issueScheduler.stop();
      researchScheduler.stop();
      stopPace?.();
      stopPace = null;
      stopPlans?.();
      stopPlans = null;
      stopWatch?.();
      stopWatch = null;
    },
  };
}
