import type { ClaudeRunRequest } from '@forgestead/agent-core/claude/runner.ts';
import type { ClaudeRunResult } from '@forgestead/agent-core/claude/types.ts';
import { JobEvents } from '@forgestead/agent-core/jobs/events.ts';
import { JobQueue } from '@forgestead/agent-core/jobs/queue.ts';
import { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { inArray } from 'drizzle-orm';

import type { JobKind } from '../api/stage-data.ts';
import { AssetService } from '../asset/asset-service.ts';
import type { AppConfig } from '../config/config.ts';
import { GoogleSettings } from '../config/google-settings.ts';
import type { VideoDatabase } from '../db/open.ts';
import { asset, episode } from '../db/schema.ts';
import { RecordEvents } from '../events/record-events.ts';
import { registerHandlers } from '../jobs/handlers.ts';
import { EpisodeService } from '../lecture/episode-service.ts';
import { registerLectureHandlers, type RenderEpisode } from '../lecture/lecture-handlers.ts';
import { ProjectService } from '../project/project-service.ts';
import { renderEpisode } from '../render/render-episode.ts';
import { StageService } from '../stage/stage-service.ts';
import type { FetchLike } from '../youtube/google-oauth.ts';
import { registerYouTubeHandlers } from '../youtube/youtube-handlers.ts';
import { YouTubeService } from '../youtube/youtube-service.ts';

/** 실행기(core `runClaude`). 시험은 core `fakeRunner().run` 을 넘긴다. */
export type RunClaude = (request: ClaudeRunRequest) => Promise<ClaudeRunResult>;

export interface ServicesOptions {
  readonly config: AppConfig;
  readonly database: VideoDatabase;
  readonly runClaude: RunClaude;
  /** 강의 영상 렌더링. 주지 않으면 실제 렌더러(브라우저, ffmpeg). 시험은 가짜를 넘긴다. */
  readonly renderEpisode?: RenderEpisode;
  /** Google API 호출(유튜브). 주지 않으면 전역 `fetch`. 시험은 가짜를 넘긴다. */
  readonly fetch?: FetchLike;
}

export interface Services {
  readonly config: AppConfig;
  readonly jobs: JobStore;
  readonly jobEvents: JobEvents;
  readonly queue: JobQueue;
  readonly records: RecordEvents;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly stages: StageService;
  readonly episodes: EpisodeService;
  readonly youtube: YouTubeService;
  /** 목소리 키와 유튜브 OAuth 클라이언트(화면 설정이 먼저, 없으면 `.env`). */
  readonly google: GoogleSettings;
  /** Google API 호출(유튜브, 목소리 시험). */
  readonly fetch: FetchLike;
  /** 끊긴 작업을 닫고 자료 상태를 맞춘 뒤 작업 줄을 돌린다. */
  start(): void;
  /** 도는 작업을 중단하고 기다린다(줄 선 작업은 다음 기동에 돈다). */
  stop(): Promise<void>;
}

/** 조립: 저장소, 작업 줄, 서비스, 작업 처리기. HTTP 라우트는 `http/app.ts` 가 이 서비스들로 만든다. */
export function createServices(options: ServicesOptions): Services {
  const { config, database } = options;
  const db = database.db;
  const jobs = new JobStore(db);
  const jobEvents = new JobEvents();
  const queue = new JobQueue(jobs, jobEvents);
  const records = new RecordEvents();
  const submit = <I>(kind: JobKind, scope: string, title: string, input: I) => queue.submit(kind, scope, title, input);
  const abortJob = (id: number) => queue.abort(id);

  const projects = new ProjectService({ db, home: config.home, jobs, records, abortJob });
  const assets = new AssetService({ db, projects, records, submit, abortJob });
  const stages = new StageService({ db, jobs, projects, assets, records, submit });
  const fetcher: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  // 클라이언트가 바뀌면 옛 클라이언트로 받은 유튜브 연결을 지운다(youtube 는 아래에서 만든다)
  const google = new GoogleSettings({ db, config, onClientChanged: () => youtube.forgetAccount() });
  const youtube = new YouTubeService({ db, config, fetch: fetcher, client: () => google.youtube() });
  const episodes = new EpisodeService({
    db,
    jobs,
    projects,
    assets,
    records,
    submit,
    youtubeReady: () => youtube.connected(),
  });

  // 자료 분석이 어떻게 끝났든(완료·실패·중단, 줄에서 중단) 자료 상태를 맞춘다
  jobEvents.subscribe((message) => {
    if (message.type === 'job' && message.job.kind === 'MATERIAL' && isFinished(message.job.status)) {
      assets.finishFromJob(message.job);
    }
    // 편 작업(대본, 화면과 렌더)이 실패하거나 멈추면 편 상태를 맞춘다
    if (message.type === 'job' && isFinished(message.job.status)) {
      episodes.finishFromJob(message.job);
    }
  });

  registerHandlers(queue, { config, jobs, projects, assets, stages, runClaude: options.runClaude });
  registerLectureHandlers(queue, {
    config,
    projects,
    assets,
    episodes,
    runClaude: options.runClaude,
    renderEpisode: options.renderEpisode ?? renderEpisode,
    tts: () => google.tts(),
  });
  registerYouTubeHandlers(queue, { config, projects, episodes, youtube });

  let started = false;
  return {
    config,
    jobs,
    jobEvents,
    queue,
    records,
    projects,
    assets,
    stages,
    episodes,
    youtube,
    google,
    fetch: fetcher,
    start() {
      if (started) {
        return;
      }
      started = true;
      const interrupted = queue.start();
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
      // 편도 같다: 쓰는 중, 만드는 중, 올리는 중에 끊긴 편을 실패로 맞춘다
      for (const row of db
        .select()
        .from(episode)
        .where(inArray(episode.status, ['WRITING', 'RENDERING', 'UPLOADING']))
        .all()) {
        const job = row.jobId === null ? null : jobs.find(row.jobId);
        if (job !== null && isFinished(job.status)) {
          episodes.finishFromJob(job);
        }
      }
    },
    async stop() {
      await queue.close();
    },
  };
}

function isFinished(status: string): boolean {
  return status === 'DONE' || status === 'FAILED' || status === 'ABORTED';
}
