import type { AutoLimitsView } from '@forgestead/agent-core/api/auto.ts';
import type { PlanUsage } from '@forgestead/agent-core/api/usage.ts';
import { AutoLimit } from '@forgestead/agent-core/auto/limits.ts';
import { type AutoGate, autoGate } from '@forgestead/agent-core/auto/pace.ts';
import type { RunClaude } from '@forgestead/agent-core/claude/runner.ts';
import { JobEvents } from '@forgestead/agent-core/jobs/events.ts';
import { JobLanes } from '@forgestead/agent-core/jobs/lanes.ts';
import { isFinished } from '@forgestead/agent-core/jobs/schema.ts';
import { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { MaintainService } from '@forgestead/agent-core/maintain/service.ts';
import { supervised } from '@forgestead/agent-core/platform/run-mode.ts';
import type { RunningProgram } from '@forgestead/agent-core/platform/running-build.ts';
import { repeat } from '@forgestead/agent-core/platform/schedule.ts';
import { inArray } from 'drizzle-orm';

import { EPISODE_BUSY } from '../api/lecture.ts';
import type { JobKind } from '../api/stage-data.ts';
import { APP_NAME, SERVER_PACKAGE } from '../app-info.ts';
import { AssetService } from '../asset/asset-service.ts';
import { registerChatHandler } from '../chat/chat-handler.ts';
import { ChatService } from '../chat/chat-service.ts';
import { registerCheckHandler } from '../check/check-handler.ts';
import { CheckService } from '../check/check-service.ts';
import { autoLimitSetting } from '../config/auto-limit.ts';
import { type AppConfig, ENV_KEYS } from '../config/config.ts';
import { GoogleSettings } from '../config/google-settings.ts';
import type { VideoDatabase } from '../db/open.ts';
import { asset, episode } from '../db/schema.ts';
import { RecordEvents } from '../events/record-events.ts';
import { registerHandlers } from '../jobs/handlers.ts';
import { CHAT_KIND, UPLOAD_KIND } from '../jobs/lanes.ts';
import { heldReason, writesEpisode } from '../jobs/pace.ts';
import { EpisodeService } from '../lecture/episode-service.ts';
import { GroupService } from '../lecture/group-service.ts';
import { registerLectureHandlers, type RenderEpisode } from '../lecture/lecture-handlers.ts';
import { produceVideo } from '../lecture/production.ts';
import { registerNameHandler } from '../project/name-handler.ts';
import { ProjectService } from '../project/project-service.ts';
import { registerKitHandler } from '../publish/kit-handler.ts';
import { registerShortHandler } from '../publish/short-handler.ts';
import { inspectEpisode } from '../render/inspect.ts';
import { renderEpisode } from '../render/render-episode.ts';
import { type SpeechEngine, speechFor } from '../render/speech.ts';
import { type RenderThumbnails, renderThumbnails } from '../render/thumbnail.ts';
import { TtsUsage } from '../render/tts-usage.ts';
import { VoiceSamples } from '../render/voice-samples.ts';
import { type InspectEpisode, registerReviewHandler } from '../review/review-handler.ts';
import { ReviewService } from '../review/review-service.ts';
import { StageService } from '../stage/stage-service.ts';
import { registerIdeaHandler } from '../topic/idea-handler.ts';
import { TopicService } from '../topic/topic-service.ts';
import { OwnVideoUploads } from '../upload/own-video.ts';
import type { FetchLike } from '../youtube/google-oauth.ts';
import { PerformanceService } from '../youtube/performance-service.ts';
import { PublishWatch } from '../youtube/publish-watch.ts';
import { registerYouTubeHandlers } from '../youtube/youtube-handlers.ts';
import { YouTubeService } from '../youtube/youtube-service.ts';
import { appProgram } from './program.ts';

/** 조립할 때 밖에서 넘기는 것. */
export interface ServicesOptions {
  /** 실행기(core `runClaude`). 시험은 core `fakeRunner().run` 을 넘긴다. */
  readonly runClaude: RunClaude;
  /** 강의 영상 렌더링. 주지 않으면 실제 렌더러(브라우저, ffmpeg). 시험은 가짜를 넘긴다. */
  readonly renderEpisode?: RenderEpisode;
  /** 썸네일 그리기(시험은 가짜를 넘긴다). */
  readonly renderThumbnails?: RenderThumbnails;
  /** 영상 검증의 정지 화면 찍기(시험은 가짜). */
  readonly inspectEpisode?: InspectEpisode;
  /** Google API 호출(유튜브). 주지 않으면 전역 `fetch`. 시험은 가짜를 넘긴다. */
  readonly fetch?: FetchLike;
  /** 지금 도는 프로그램(「재시작 적용」 판정). `main.ts` 가 가장 먼저 잡아 넘긴다. */
  readonly program?: RunningProgram;
  /** Claude 구독 사용률(기다리지 않는다). 없으면 모르는 것으로 본다. `main.ts` 가 core `knownPlan` 을 넘긴다. */
  readonly plan?: () => PlanUsage | null;
  /** 통합 화면의 배분(시험이 바꾼다). 없으면 알림 폴더에서 읽는다. */
  readonly pace?: AutoGate;
}

export interface Services {
  readonly config: AppConfig;
  readonly jobs: JobStore;
  readonly jobEvents: JobEvents;
  /** 작업 줄. 채팅은 곁줄에서 돌아 다른 작업이 도는 동안에도 답한다. */
  readonly queue: JobLanes;
  readonly abortJob: (id: number) => boolean;
  readonly records: RecordEvents;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly topics: TopicService;
  /** 내용 검증의 기록. */
  readonly checks: CheckService;
  readonly reviews: ReviewService;
  readonly episodes: EpisodeService;
  /** 묶음: 자료를 한 번 넣은 것. */
  readonly groups: GroupService;
  /** 사람이 만든 완성 영상 넣기. */
  readonly ownVideos: OwnVideoUploads;
  readonly chat: ChatService;
  readonly youtube: YouTubeService;
  /** 공개한 영상의 성과. */
  readonly performance: PerformanceService;
  /** 목소리 키와 유튜브 OAuth 클라이언트(화면 설정이 먼저, 없으면 `.env`). */
  readonly google: GoogleSettings;
  /** 목소리 종류마다 이번 달에 쓴 글자 수와 한도. */
  readonly ttsUsage: TtsUsage;
  /** 지금 설정의 음성 엔진. `voice` 는 프로젝트에서 고른 목소리(null 이면 설정의 기본). */
  readonly speech: (charsPerSec: number, voice: string | null) => SpeechEngine;
  readonly voiceSamples: VoiceSamples;
  readonly renderThumbnails: RenderThumbnails;
  /** Google API 호출(유튜브, 목소리 시험). */
  readonly fetch: FetchLike;
  /** 위 막대 렌치 단추의 「플랫폼 관리」. */
  readonly maintain: MaintainService;
  readonly program: RunningProgram;
  /** 재시작하면 끊기는 것의 수: 도는 작업, 도는 채팅, 플랫폼 관리 요청. 줄 선 작업은 다시 뜬 뒤 돈다. */
  busy(): number;
  /** 끊긴 작업을 닫고 자료 상태를 맞춘 뒤 작업 줄을 돌린다. */
  start(): void;
  /** 도는 작업을 중단하고 기다린다(줄 선 작업은 다음 기동에 돈다). */
  stop(): Promise<void>;
  /** 마지막에 알던 Claude 구독 사용률. 모르면 null. */
  readonly plan: () => PlanUsage | null;
  /** 통합 화면의 배분 */
  readonly pace: AutoGate;
  /** 이 플랫폼의 시간대와 하루 한도 */
  readonly limit: AutoLimit;
  /** 줄에서 기다리는 작업을 시작하지 않는 이유. 막힌 작업이 없으면 null. */
  readonly waiting: () => string | null;
  /** 한도를 저장하고, 풀린 작업을 바로 시작한다. */
  readonly saveLimits: (body: unknown) => AutoLimitsView;
}

/** 한도가 풀렸는지 보는 간격 */
const LIMIT_MS = 30_000;

/** 조립: 저장소, 작업 줄, 서비스, 작업 처리기. HTTP 라우트는 `http/app.ts` 가 이 서비스들로 만든다. */
export function createServices(config: AppConfig, database: VideoDatabase, options: ServicesOptions): Services {
  const db = database.db;
  const jobs = new JobStore(db);
  const jobEvents = new JobEvents();
  const pace = options.pace ?? autoGate('video', config.peers);
  const limit = new AutoLimit({
    ...autoLimitSetting(db),
    startedSince: (at) =>
      jobs.list({ kinds: ['EPISODE'], limit: 500 }).filter((j) => writesEpisode(j) && j.startedAt !== null && j.startedAt >= at).length,
    unit: '편',
  });
  const held = heldReason(pace, limit);
  const waiting = () => {
    for (const job of jobs.list({ statuses: ['QUEUED'], limit: 500 })) {
      const why = held(job);
      if (why !== null) {
        return why;
      }
    }
    return null;
  };
  const queue = new JobLanes(db, jobEvents, [[CHAT_KIND], [UPLOAD_KIND]], { holds: (job) => held(job) !== null });
  const wake = () => {
    queue.wake();
    // 화면이 줄의 상태를 다시 읽게 한다
    jobEvents.publish({ type: 'queue', status: queue.status() });
  };
  const abortJob = (id: number) => queue.abort(id);
  const records = new RecordEvents();
  const submit = <I>(kind: JobKind, scope: string, title: string, input: I) => queue.submit(kind, scope, title, input);

  const projects = new ProjectService({ db, home: config.home, jobs, records, abortJob });
  const assets = new AssetService({ db, projects, records, submit, abortJob });
  const checks = new CheckService({ db, records, submit, abortJob });
  const reviews = new ReviewService({ db, records, submit, abortJob });
  const stages: StageService = new StageService({
    db,
    jobs,
    projects,
    assets,
    records,
    checks,
    submit,
    // episodes 는 아래에서 만든다
    produce: (projectId) => produceVideo({ stages, episodes }, projectId),
  });
  const topics = new TopicService({ db, projects, assets, records, jobs, submit });
  const fetcher: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  // 클라이언트가 바뀌면 옛 클라이언트로 받은 유튜브 연결을 지운다(youtube 는 아래에서 만든다)
  const google = new GoogleSettings({ db, config, onClientChanged: () => youtube.forgetAccount() });
  const ttsUsage = new TtsUsage({ db });
  const youtube = new YouTubeService({ db, config, fetch: fetcher, client: () => google.youtube(), records });
  const groups = new GroupService({ db, jobs, projects, assets, records });
  groups.adoptOld();
  const episodes = new EpisodeService({
    db,
    jobs,
    projects,
    assets,
    groups,
    stages,
    checks,
    reviews,
    records,
    submit,
    abortJob,
    youtubeReady: () => youtube.connected(),
  });

  const performance = new PerformanceService({ episodes, youtube });
  const publishWatch = new PublishWatch({ episodes, youtube });
  const ownVideos = new OwnVideoUploads({ config, projects, episodes });

  const chat = new ChatService({
    db,
    jobs,
    projects,
    records,
    submit: (kind, scope, title, input) => queue.submit(kind, scope, title, input),
  });

  // 자료 분석이 어떻게 끝났든(완료·실패·중단, 줄에서 중단) 자료 상태를 맞춘다
  jobEvents.subscribe((message) => {
    if (message.type === 'job' && message.job.kind === 'MATERIAL' && isFinished(message.job.status)) {
      assets.finishFromJob(message.job);
    }
    // 편 작업(대본, 화면과 렌더)이 실패하거나 멈추면 편 상태를 맞춘다
    if (message.type === 'job' && isFinished(message.job.status)) {
      checks.finishFromJob(message.job);
      reviews.finishFromJob(message.job);
      episodes.finishFromJob(message.job);
      chat.jobFinished(message.job);
    }
  });

  const speech = (charsPerSec: number, voice: string | null): SpeechEngine => {
    const base = google.tts();
    const tts = { ...base, voice: voice ?? base.voice };
    return speechFor(tts, charsPerSec, { meter: ttsUsage.meter(tts.voice), fetch: fetcher as typeof fetch });
  };
  registerHandlers(queue, { config, jobs, projects, assets, stages, performance, runClaude: options.runClaude });
  const videos = {
    config,
    projects,
    assets,
    stages,
    episodes,
    groups,
    performance,
    runClaude: options.runClaude,
    renderEpisode: options.renderEpisode ?? renderEpisode,
    inspectEpisode: options.inspectEpisode ?? inspectEpisode,
    speech,
  };
  registerLectureHandlers(queue, videos);
  registerShortHandler(queue, videos);
  registerCheckHandler(queue, { config, projects, assets, stages, episodes, checks, runClaude: options.runClaude });
  registerReviewHandler(queue, {
    config,
    projects,
    episodes,
    reviews,
    runClaude: options.runClaude,
    inspectEpisode: options.inspectEpisode ?? inspectEpisode,
    speech,
  });
  registerNameHandler(queue, { config, projects, episodes, groups, runClaude: options.runClaude });
  registerIdeaHandler(queue, { config, projects, episodes, topics, performance, runClaude: options.runClaude });
  registerChatHandler(queue, {
    config,
    jobs,
    projects,
    assets,
    stages,
    episodes,
    chat,
    runClaude: options.runClaude,
  });
  const drawThumbs = options.renderThumbnails ?? renderThumbnails;
  registerKitHandler(queue, {
    config,
    projects,
    assets,
    stages,
    episodes,
    performance,
    runClaude: options.runClaude,
    renderThumbnails: drawThumbs,
  });
  registerYouTubeHandlers(queue, { config, projects, episodes, youtube });

  const program = options.program ?? appProgram();
  const maintain = new MaintainService({
    db,
    run: options.runClaude,
    appName: APP_NAME,
    serverPackage: SERVER_PACKAGE,
    home: config.home,
    repoDir: config.maintainRepoDir,
    repoEnvKey: ENV_KEYS.maintainRepoDir,
    port: config.port,
    model: config.model,
    effort: config.effort,
    program,
    supervised: supervised(config.runMode),
    denyReadDirs: [config.peers.runDir],
    limitedUntil: () => queue.status().pausedUntil,
    onLimit: (until, reason) => queue.pause(until, reason),
  });

  let started = false;
  let stopPace = () => {};
  let stopLimit = () => {};
  return {
    config,
    jobs,
    jobEvents,
    queue,
    abortJob,
    records,
    projects,
    assets,
    stages,
    topics,
    checks,
    reviews,
    episodes,
    groups,
    ownVideos,
    chat,
    youtube,
    performance,
    google,
    ttsUsage,
    speech,
    voiceSamples: new VoiceSamples(config.home),
    fetch: fetcher,
    renderThumbnails: drawThumbs,
    maintain,
    program,
    plan: options.plan ?? (() => null),
    pace,
    limit,
    waiting,
    saveLimits: (body) => {
      const saved = limit.save(body);
      wake();
      return saved;
    },
    busy: () => queue.runningCount() + (maintain.busy() ? 1 : 0),
    start() {
      if (started) {
        return;
      }
      started = true;
      maintain.start();
      publishWatch.start();
      stopPace = pace.watch(wake);
      // 시간대가 되거나 날이 바뀌면 이어 간다
      let last = waiting();
      stopLimit = repeat(
        '자동 진행 한도',
        () => {
          const next = waiting();
          if (next !== last) {
            last = next;
            wake();
          }
        },
        { initialDelayMs: LIMIT_MS, delayMs: LIMIT_MS },
      );
      // 채팅은 끊긴 작업에 맞춰 기록을 정리한 뒤에 돈다
      queue.start((interrupted) => {
        if (interrupted.length > 0) {
          log.warn(`재시작으로 끊긴 작업 ${interrupted.length}개를 실패로 닫았습니다: ${interrupted.map((j) => `#${j.id}`).join(', ')}`);
        }
        // 앞 프로세스에서 끝난 자료 분석의 자료 상태가 남아 있으면 맞춘다(끊김, 줄에서 중단)
        for (const row of db
          .select()
          .from(asset)
          .where(inArray(asset.status, ['NEW', 'ANALYZING']))
          .all()) {
          const job = row.jobId === null ? null : jobs.find(row.jobId);
          if (job !== null && isFinished(job.status)) {
            assets.finishFromJob(job);
          }
        }
        checks.recover(jobs);
        reviews.recover(jobs);
        // 편도 같다: 쓰는 중, 만드는 중, 올리는 중에 끊긴 편을 실패로 맞춘다
        for (const row of db
          .select()
          .from(episode)
          .where(inArray(episode.status, [...EPISODE_BUSY]))
          .all()) {
          const job = row.jobId === null ? null : jobs.find(row.jobId);
          if (job !== null && isFinished(job.status)) {
            episodes.finishFromJob(job);
          }
        }
        for (const row of episodes.shortsMaking()) {
          const job = row.short!.jobId === null ? null : jobs.find(row.short!.jobId);
          if (job !== null && isFinished(job.status)) {
            episodes.shortNotMade(job);
          }
        }
        chat.recover();
      });
    },
    async stop() {
      stopPace();
      stopLimit();
      publishWatch.stop();
      await Promise.all([queue.close(), maintain.close()]);
    },
  };
}
