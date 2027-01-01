import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type { CheckFinding, CheckStatus } from '../api/check.ts';
import type { EpisodeSource, EpisodeStatus, Privacy } from '../api/lecture.ts';
import type { LookName, MusicName } from '../api/looks.ts';
import type { EpisodePerformance } from '../api/performance.ts';
import type { NameIdea } from '../api/playlist.ts';
import type { PublishKit } from '../api/publish-kit.ts';
import type { ReviewFinding, ReviewOpinion, ReviewStatus } from '../api/review.ts';
import type { Short } from '../api/short.ts';
import type {
  AssetKind,
  AssetStatus,
  Category,
  Feedback,
  MaterialNotes,
  OutputStatus,
  Production,
  ProjectStage,
  QuestionStatus,
  StageData,
  StageName,
} from '../api/stage-data.ts';
import type { Story } from '../api/story.ts';
import type { TopicSource } from '../api/topic.ts';
import type { TtsTier } from '../api/tts.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { Chapter } from '../render/captions.ts';

/**
 * 영상 제품의 테이블(설계 6.6). 작업 줄의 `job`·`job_event`·`job_queue_pause` 는 core 것을 다시 내보낸다 — 그래야
 * `bun run db:generate` 가 마이그레이션에 넣는다.
 *
 * 형식 규칙은 core 와 같다: 시각은 밀리초 정수(UTC), id 는 AUTOINCREMENT(화면이 번호로 가리킨다).
 * 바꾼 뒤에는 `bun run db:generate <이름>` 으로 마이그레이션을 만든다(이미 낸 마이그레이션은 고치지 않는다).
 */
export { job, jobEvent, jobQueuePause } from '@forgestead/agent-core/jobs/schema.ts';
// 「플랫폼 관리」 창의 요청(core)
export { maintainTurn } from '@forgestead/agent-core/maintain/schema.ts';

/** 지금 시각(밀리초). `unixepoch('subsec')` 는 macOS 의 옛 SQLite(3.39)에 없어 `julianday` 로 잰다(core 와 같다). */
const NOW_MS = sql`(cast(round((julianday('now') - 2440587.5) * 86400000) as integer))`;

const time = (name: string) => integer(name, { mode: 'timestamp_ms' });

export const project = sqliteTable('project', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  /** 프로젝트 폴더(홈 기준 상대 경로, 예: `projects/3`). */
  folder: text('folder').notNull(),
  stage: text('stage').$type<ProjectStage>().notNull().default('MATERIAL'),
  createdAt: time('created_at').notNull().default(NOW_MS),
  /** 영상 분류(강의, 발표). null 이면 분류 없음(0.3.0 앞에 만든 프로젝트). */
  category: text('category').$type<Category>(),
  /** 목표 길이(초). null 이면 Claude 가 정한다. */
  targetSec: integer('target_sec'),
  /** 말하기 속도(초당 글자, 공백 제외). null 이면 기본(초당 7자). 0.8.0 에서 더했다. */
  speechRate: real('speech_rate'),
  /** AI 목소리의 Google 이름. null 이면 설정의 기본 목소리. 0.37.0 에서 더했다. */
  voice: text('voice'),
  /** 시리즈의 색과 배경 음악. null 이면 처음 것(0.41.0 앞에 만든 프로젝트). */
  look: text('look').$type<LookName>(),
  music: text('music').$type<MusicName>(),
  /** 보드에서 프로젝트를 나누는 태그(사람이 붙인다). Claude 에게는 가지 않는다. */
  tags: text('tags', { mode: 'json' }).$type<readonly string[]>().notNull().default([]),
  /** 강의 영상: 주제 나누기 뒤 사람 승인을 기다린다. 0.11.0 에서 더했다. */
  approveTopics: integer('approve_topics', { mode: 'boolean' }).notNull().default(false),
  /** 강의 영상: 편의 화면 설계 뒤 사람 승인을 기다린다. */
  approveScripts: integer('approve_scripts', { mode: 'boolean' }).notNull().default(false),
  /** 강의 영상: 영상이 나오면 유튜브에 비공개로 올린다(연결했을 때만). 0.13.0 에서 더했다. */
  autoUpload: integer('auto_upload', { mode: 'boolean' }).notNull().default(true),
  /** 강의 영상: 과목 이름(유튜브 재생목록). null 이면 프로젝트 이름. */
  course: text('course'),
  /** 제작 방식. null 이면 고르기 전(0.26.0 앞에 만든 프로젝트는 장면이 있으면 직접 촬영으로 본다). */
  production: text('production').$type<Production>(),
  /** 업로드하지 않고 마쳤다. null 이면 정하지 않음(0.26.0 앞에 장면까지 승인한 프로젝트는 마친 것으로 본다). */
  closed: integer('closed', { mode: 'boolean' }),
  /** 에이전트가 대본을 쓰면 다른 에이전트가 노트, 자료와 대조한다. */
  checkContent: integer('check_content', { mode: 'boolean' }).notNull().default(true),
  /** 영상을 찍기 전에 다른 에이전트가 장면마다 정지 화면을 본다. 0.39.0 에서 더했다. */
  checkVideo: integer('check_video', { mode: 'boolean' }).notNull().default(true),
  /** 공개 준비(썸네일, 제목, 설명)를 사람이 확인한 뒤 업로드한다. 0.42.0 에서 더했다. */
  approvePublish: integer('approve_publish', { mode: 'boolean' }).notNull().default(true),
  /** 공개 준비 뒤에 쇼츠도 만든다. 0.43.0 에서 더했다. */
  makeShorts: integer('make_shorts', { mode: 'boolean' }).notNull().default(true),
  /** AI 가 추천한 재생목록 이름. 추천받기 전이면 null. 0.47.0 에서 더했다. */
  nameIdeas: text('name_ideas', { mode: 'json' }).$type<readonly NameIdea[]>(),
});

/** 묶음: 자료를 한 번 넣은 것과, 거기서 나눈 영상들. 유튜브에는 보이지 않고 재생목록의 차례만 묶음 차례를 따른다. */
export const videoGroup = sqliteTable(
  'video_group',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** 나눈 영상 가운데 만들 것을 사람이 고르기를 기다린다(주제 승인을 켰을 때). */
    waiting: integer('waiting', { mode: 'boolean' }).notNull().default(false),
    createdAt: time('created_at').notNull().default(NOW_MS),
  },
  (t) => [index('idx_video_group_project').on(t.projectId, t.id)],
);

export const asset = sqliteTable(
  'asset',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<AssetKind>().notNull(),
    /** 파일 이름(자료는 `materials/`, 설명은 `briefs/` 안). */
    file: text('file').notNull(),
    mime: text('mime').notNull(),
    /** 쪽/슬라이드 수(모르면 null). */
    pages: integer('pages'),
    /** 뽑은 글 파일(프로젝트 폴더 기준, PPTX 의 `materials/<파일>.pptx.md`). */
    extractedFile: text('extracted_file'),
    status: text('status').$type<AssetStatus>().notNull(),
    analysis: text('analysis', { mode: 'json' }).$type<MaterialNotes>(),
    /** 마지막 자료 분석 작업. */
    jobId: integer('job_id'),
    /** 분석 실패 이유. */
    error: text('error'),
    createdAt: time('created_at').notNull().default(NOW_MS),
    /** 사람이 붙인 짧은 코멘트(자료와 설명 모두). 프롬프트에 함께 실린다. */
    comment: text('comment'),
    /** 이 자료를 넣은 묶음. null 이면 프로젝트의 모든 영상이 함께 쓰는 자료다. */
    groupId: integer('group_id').references(() => videoGroup.id),
  },
  (t) => [index('idx_asset_project').on(t.projectId, t.id)],
);

export const stageOutput = sqliteTable(
  'stage_output',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    stage: text('stage').$type<StageName>().notNull(),
    version: integer('version').notNull(),
    data: text('data', { mode: 'json' }).$type<StageData>().notNull(),
    status: text('status').$type<OutputStatus>().notNull(),
    /** 이 판에 남긴 검토 피드백(전체 글 + 항목별 코멘트). */
    feedback: text('feedback', { mode: 'json' }).$type<Feedback>(),
    /** 이 판을 만든 작업. */
    jobId: integer('job_id'),
    createdAt: time('created_at').notNull().default(NOW_MS),
  },
  (t) => [uniqueIndex('uq_stage_output_version').on(t.projectId, t.stage, t.version)],
);

export const question = sqliteTable(
  'question',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    stage: text('stage').$type<StageName>().notNull(),
    text: text('text').notNull(),
    why: text('why').notNull(),
    answer: text('answer'),
    status: text('status').$type<QuestionStatus>().notNull(),
    /** 질문을 남긴 작업. */
    jobId: integer('job_id'),
    createdAt: time('created_at').notNull().default(NOW_MS),
    answeredAt: time('answered_at'),
  },
  (t) => [index('idx_question_project').on(t.projectId, t.id)],
);

/** 강의 영상의 편(설계 `docs/specs/2026-12-21-lecture-video.md`). 주제 나누기가 만들고 편 작업이 화면 설계를 채운다. */
export const episode = sqliteTable(
  'episode',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** 편 번호(1부터, 프로젝트 안에서). */
    number: integer('number').notNull(),
    title: text('title').notNull(),
    goal: text('goal').notNull(),
    covers: text('covers', { mode: 'json' }).$type<string[]>().notNull(),
    targetSec: integer('target_sec').notNull(),
    status: text('status').$type<EpisodeStatus>().notNull(),
    visual: text('visual', { mode: 'json' }).$type<EpisodeVisual>(),
    /** 마지막 작업(화면 설계나 렌더). */
    jobId: integer('job_id'),
    error: text('error'),
    /** 렌더링한 영상의 길이(초). */
    videoSec: real('video_sec'),
    /** 렌더할 때 나온 유튜브 챕터(설명란에 붙인다). */
    chapters: text('chapters', { mode: 'json' }).$type<Chapter[]>(),
    /** 유튜브 영상 id. 올리지 않았으면 null. */
    youtubeId: text('youtube_id'),
    youtubePrivacy: text('youtube_privacy').$type<Privacy>(),
    uploadedAt: time('uploaded_at'),
    /** 썸네일을 넣지 못한 이유(채널 인증 전 등). */
    thumbnailError: text('thumbnail_error'),
    createdAt: time('created_at').notNull().default(NOW_MS),
    source: text('source').$type<EpisodeSource>().notNull().default('NOTES'),
    /** 바탕으로 쓴 대본 버전(`stage_output.version`). */
    scriptVersion: integer('script_version'),
    /** 사람이 넣은 완성 파일의 이름(편 폴더 안). null 이면 만든 영상 `episode.mp4`. */
    ownFile: text('own_file'),
    /** 유튜브에 예약한 공개 시각. 공개되거나 취소하면 null. */
    publishAt: time('publish_at'),
    /** 처음 공개한 때. 한 번이라도 공개한 영상은 유튜브가 예약을 받지 않는다. */
    publishedAt: time('published_at'),
    /** 마지막으로 읽은 유튜브 성과. 새 기획과 주제 후보의 근거로 쓴다. */
    performance: text('performance', { mode: 'json' }).$type<EpisodePerformance>(),
    /** 공개 준비: 썸네일, 제목, 설명, 태그. 영상을 다시 만들면 비운다. */
    kit: text('kit', { mode: 'json' }).$type<PublishKit>(),
    /** 쇼츠. 영상을 다시 만들면 비운다. */
    short: text('short', { mode: 'json' }).$type<Short>(),
    /** 본편과 함께 업로드한 쇼츠의 유튜브 id. 공개 범위는 본편을 따른다. */
    shortYoutubeId: text('short_youtube_id'),
    /** 쇼츠를 업로드하지 못했거나 공개 범위를 맞추지 못한 이유. */
    shortYoutubeError: text('short_youtube_error'),
    /** 대본보다 먼저 짠 이야기(제목 후보, 질문, 반전, 결론)와 시청자 점검. 0.46.0 에서 더했다. */
    story: text('story', { mode: 'json' }).$type<Story>(),
    /** 사람이 적은 자기 경험(선택). */
    experience: text('experience'),
    /** 이 영상을 나눈 묶음. 주제를 직접 적었거나 완성 파일을 넣은 영상은 null. 0.47.0 에서 더했다. */
    groupId: integer('group_id').references(() => videoGroup.id),
    /** 사람이 직접 적은 주제. 자료 없이 만드는 영상의 바탕이다. */
    note: text('note'),
  },
  (t) => [uniqueIndex('uq_episode_number').on(t.projectId, t.number)],
);

/** 내용 검증의 결과. 대본 버전이나 편 하나를 가리킨다(둘 중 하나만 있다). */
export const contentCheck = sqliteTable(
  'content_check',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    versionId: integer('version_id').references(() => stageOutput.id, { onDelete: 'cascade' }),
    episodeId: integer('episode_id').references(() => episode.id, { onDelete: 'cascade' }),
    jobId: integer('job_id'),
    status: text('status').$type<CheckStatus>().notNull(),
    summary: text('summary'),
    findings: text('findings', { mode: 'json' }).$type<CheckFinding[]>().notNull(),
    /** 앞 검증에서 나와 이 내용에 이미 반영한 지적. */
    fixed: text('fixed', { mode: 'json' }).$type<CheckFinding[]>().notNull(),
    error: text('error'),
    createdAt: time('created_at').notNull().default(NOW_MS),
  },
  (t) => [index('idx_content_check_project').on(t.projectId, t.id)],
);

/**
 * 영상 검증(편마다 하나). 화면이 바뀌면 `STALE` 로 두고 결과는 보이지 않는다. 지우지 않는 것은 `clean`(지적이 없던 장면) 때문이다:
 * 다음 검증은 바뀐 장면만 본다.
 */
export const videoReview = sqliteTable(
  'video_review',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    projectId: integer('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    episodeId: integer('episode_id')
      .notNull()
      .references(() => episode.id, { onDelete: 'cascade' }),
    jobId: integer('job_id'),
    status: text('status').$type<ReviewStatus | 'STALE'>().notNull(),
    summary: text('summary'),
    findings: text('findings', { mode: 'json' }).$type<readonly ReviewFinding[]>().notNull().default([]),
    opinions: text('opinions', { mode: 'json' }).$type<readonly ReviewOpinion[]>().notNull().default([]),
    /** 이미 반영한 지적과, 저절로 반영한 횟수. */
    fixed: text('fixed', { mode: 'json' }).$type<readonly ReviewFinding[]>().notNull().default([]),
    fixes: integer('fixes').notNull().default(0),
    /** 지적이 없던 장면의 해시(`sceneKey`). */
    clean: text('clean', { mode: 'json' }).$type<readonly string[]>().notNull().default([]),
    error: text('error'),
    createdAt: time('created_at').notNull().default(NOW_MS),
  },
  (t) => [index('idx_video_review_episode').on(t.episodeId)],
);

/** 주제 후보. 고르면 프로젝트가 되고, 그 프로젝트를 삭제하면 후보도 함께 사라진다. */
export const topic = sqliteTable('topic', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  note: text('note').notNull(),
  source: text('source').$type<TopicSource>().notNull(),
  /** 이 후보로 만든 프로젝트. 아직 고르지 않았으면 null. */
  projectId: integer('project_id').references(() => project.id, { onDelete: 'cascade' }),
  createdAt: time('created_at').notNull().default(NOW_MS),
});

/**
 * 연결한 유튜브 계정(한 행, id 1). 새로 고침 토큰은 이 PC 의 DB 에만 두고 API 응답에 싣지 않는다.
 */
export const youtubeAccount = sqliteTable('youtube_account', {
  id: integer('id').primaryKey(),
  channelId: text('channel_id').notNull(),
  channelTitle: text('channel_title').notNull(),
  refreshToken: text('refresh_token').notNull(),
  connectedAt: time('connected_at').notNull().default(NOW_MS),
});

/** 재생목록 이름마다 만든 유튜브 재생목록. */
export const youtubePlaylist = sqliteTable('youtube_playlist', {
  course: text('course').primaryKey(),
  playlistId: text('playlist_id').notNull(),
  /** 유튜브에 지금 적힌 이름. 이름을 바꿨는데 유튜브에 아직 못 적었으면 `course` 와 다르다. null 이면 같다. */
  title: text('title'),
});

/** 키-값 설정(화면에서 바꾸는 값). */
export const setting = sqliteTable('setting', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

/** 목소리 종류마다 한 달에 Google 에 보낸 글자 수. 프로젝트를 삭제해도 남는다(이미 쓴 무료 한도는 돌아오지 않는다). */
export const ttsUsage = sqliteTable(
  'tts_usage',
  {
    /** Google 결제 기준(태평양 시간)의 달. 예: `2026-12`. */
    month: text('month').notNull(),
    tier: text('tier').$type<TtsTier>().notNull(),
    /** 이 플랫폼이 보낸 글자 수. */
    chars: integer('chars').notNull().default(0),
    /** 이 플랫폼이 세지 못한 글자 수(Google 보고서와의 차이). */
    otherChars: integer('other_chars').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.month, t.tier] })],
);

export type ProjectRow = typeof project.$inferSelect;
export type VideoGroupRow = typeof videoGroup.$inferSelect;
export type AssetRow = typeof asset.$inferSelect;
export type StageOutputRow = typeof stageOutput.$inferSelect;
export type QuestionRow = typeof question.$inferSelect;
export type EpisodeRow = typeof episode.$inferSelect;
export type ContentCheckRow = typeof contentCheck.$inferSelect;
export type VideoReviewRow = typeof videoReview.$inferSelect;
export type TopicRow = typeof topic.$inferSelect;
export type YouTubeAccountRow = typeof youtubeAccount.$inferSelect;
