import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { LectureSettings } from '../api/lecture.ts';
import { checkSpeechRate, cleanTags, PROJECT_NAME_MAX_CHARS, TARGET_MAX_SEC, TARGET_MIN_SEC } from '../api/limits.ts';
import { FIRST_LOOK, FIRST_MUSIC, isLook, isMusic, leastUsed, type LookName, LOOKS, type MusicName, MUSICS } from '../api/looks.ts';
import type { NameIdea } from '../api/playlist.ts';
import {
  CATEGORIES,
  type Category,
  CATEGORY_LABELS,
  type JobKind,
  type Production,
  type ProjectSettings,
  STAGES,
} from '../api/stage-data.ts';
import type { ProjectSummary } from '../api/types.ts';
import { voiceInfo } from '../api/voices.ts';
import { PROJECTS_DIR } from '../config/config.ts';
import type { VideoDatabase } from '../db/open.ts';
import { contentCheck, episode, project, type ProjectRow, question, videoGroup, videoReview } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { activeJobsOf } from '../jobs/views.ts';
import { PLAYLIST_ORDER } from '../lecture/episode-records.ts';
import { coverUrl } from '../lecture/episode-view.ts';
import { shownStatus } from '../review/review-service.ts';
import { currentVersion, decideSettings, projectStage, reviewPending, TransitionError } from '../stage/machine.ts';
import { readSnapshot } from '../stage/snapshot.ts';
import { nextOf, playlistProgress, screenLocks, videoState } from './progress.ts';

/** 프로젝트 폴더 안의 세 폴더(설계 6.1). */
export const PROJECT_FOLDERS = ['materials', 'briefs', 'outputs'] as const;

const FOLDER = new RegExp(`^${PROJECTS_DIR}/\\d+$`);

/** 프로젝트에서 고칠 수 있는 것. 주지 않은 칸은 그대로 둔다. */
export interface ProjectPatch extends Partial<ProjectSettings> {
  readonly name?: string;
  /** 말하기 속도(초당 글자, null 이면 기본). */
  readonly speechRate?: number | null;
  /** AI 목소리(`VOICES` 의 이름, null 이면 설정의 기본). */
  readonly voice?: string | null;
  /** 시리즈의 색과 배경 음악. 만들 때 주지 않으면 덜 쓴 것으로 정한다. */
  readonly look?: string;
  readonly music?: string;
  /** 보드의 태그(통째로 바꾼다). */
  readonly tags?: readonly string[];
}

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

  /** 분류와 목표 길이는 주지 않으면 비운다(분류 없음, Claude 가 정함). */
  create(name: string, settings: Omit<ProjectPatch, 'name'> = {}): ProjectRow {
    const clean = cleanName(name);
    const category = cleanCategory(settings.category ?? null);
    const targetSec = cleanTarget(settings.targetSec ?? null);
    const speechRate = cleanSpeechRate(settings.speechRate ?? null);
    const voice = cleanVoice(settings.voice ?? null);
    const tags = checkTags(settings.tags ?? []);
    const others = this.deps.db.select({ look: project.look, music: project.music }).from(project).all();
    const look =
      settings.look === undefined
        ? leastUsed(
            LOOKS.map((l) => l.name),
            others.map((o) => o.look),
            FIRST_LOOK,
          )
        : cleanLook(settings.look);
    const music =
      settings.music === undefined
        ? leastUsed(
            MUSICS.map((m) => m.name),
            others.map((o) => o.music),
            FIRST_MUSIC,
          )
        : cleanMusic(settings.music);
    const row = this.deps.db.transaction((tx) => {
      const inserted = tx
        .insert(project)
        .values({ name: clean, folder: '', category, targetSec, speechRate, voice, look, music, tags })
        .returning()
        .get();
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

  /** 재생목록 이름을 견주는 데 쓰는 것만. */
  names(): { readonly id: number; readonly name: string; readonly course: string | null }[] {
    return this.deps.db.select({ id: project.id, name: project.name, course: project.course }).from(project).all();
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
      .select({ stage: question.stage })
      .from(question)
      .where(and(eq(question.projectId, row.id), eq(question.status, 'OPEN')))
      .all();
    const rows = this.deps.db
      .select({
        id: episode.id,
        number: episode.number,
        title: episode.title,
        status: episode.status,
        source: episode.source,
        hasScript: sql<number>`${episode.visual} is not null`,
        videoSec: episode.videoSec,
        ownFile: episode.ownFile,
        youtubeId: episode.youtubeId,
        youtubePrivacy: episode.youtubePrivacy,
        publishAt: episode.publishAt,
        jobId: episode.jobId,
        kit: episode.kit,
        short: episode.short,
        check: contentCheck.status,
        review: videoReview.status,
      })
      .from(episode)
      .leftJoin(contentCheck, eq(contentCheck.episodeId, episode.id))
      .leftJoin(videoReview, eq(videoReview.episodeId, episode.id))
      .where(eq(episode.projectId, row.id))
      .orderBy(...PLAYLIST_ORDER)
      .all();
    const videos = rows.map((e) => {
      const jobKind = e.status === 'FAILED' && e.jobId !== null ? (this.deps.jobs.find(e.jobId)?.kind ?? null) : null;
      return videoState(row, { ...e, hasScript: e.hasScript === 1 }, jobKind, e.check, shownStatus(e.review));
    });
    const groupsWaiting = this.deps.db
      .select({ id: videoGroup.id })
      .from(videoGroup)
      .where(and(eq(videoGroup.projectId, row.id), eq(videoGroup.waiting, true)))
      .all().length;
    const script = videos.find((v) => v.source === 'SCRIPT') ?? null;
    const shown = rows.findLast((e) => e.videoSec !== null);
    // 채팅은 보드와 탭의 「도는 중」으로 치지 않는다
    const active = activeJobsOf(this.deps.jobs, row.id).find((j) => j.kind !== 'CHAT');
    const stages = Object.fromEntries(
      STAGES.map((stage) => {
        const cur = currentVersion(s, stage);
        return [stage, cur === null ? null : { version: cur.version, status: cur.status }];
      }),
    ) as ProjectSummary['stages'];
    const summary = {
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
      category: row.category,
      targetSec: row.targetSec,
      speechRate: row.speechRate,
      voice: row.voice,
      look: row.look ?? FIRST_LOOK,
      music: row.music ?? FIRST_MUSIC,
      tags: row.tags,
      settingsBlocked: refusal(() => decideSettings(s)),
      reviewPending: reviewPending(s),
      openQuestions: open.length,
      stages,
      production: s.production,
      // 옛 프로젝트(0.26.0 앞)는 장면까지 승인하면 끝이었다
      closed: row.closed ?? (row.production === null && currentVersion(s, 'SCENES')?.status === 'APPROVED' && rows.length === 0),
      script,
      coverUrl: shown === undefined ? null : coverUrl(row.id, shown, this.dir(row)),
      locks: screenLocks(s, new Set(open.map((q) => q.stage)), script !== null),
      activeJob:
        active === undefined ? null : { id: active.id, kind: active.kind as JobKind, status: active.status as 'QUEUED' | 'RUNNING' },
    } satisfies Omit<ProjectSummary, 'lecture'>;
    return { ...summary, lecture: { ...playlistProgress(videos, groupsWaiting), next: nextOf(summary, videos, groupsWaiting) } };
  }

  rename(id: number, name: string): ProjectRow {
    return this.update(id, { name });
  }

  /**
   * 이름, 분류, 목표 길이, 태그를 고친다. 주지 않은 것은 그대로 두고, null 은 지운다(분류 없음, Claude 가 정함).
   * 분류나 목표 길이가 실제로 바뀔 때만 상태 기계에 묻는다(단계 작업이 줄에 있거나 돌면 거절).
   */
  update(id: number, patch: ProjectPatch): ProjectRow {
    const row = this.get(id);
    const name = patch.name === undefined ? row.name : cleanName(patch.name);
    const category = patch.category === undefined ? row.category : cleanCategory(patch.category);
    const targetSec = patch.targetSec === undefined ? row.targetSec : cleanTarget(patch.targetSec);
    const speechRate = patch.speechRate === undefined ? row.speechRate : cleanSpeechRate(patch.speechRate);
    // 목소리는 렌더링할 때만 읽으므로 단계 작업이 도는 중에도 바꿀 수 있다
    const voice = patch.voice === undefined ? row.voice : cleanVoice(patch.voice);
    const look = patch.look === undefined ? row.look : cleanLook(patch.look);
    const music = patch.music === undefined ? row.music : cleanMusic(patch.music);
    const tags = patch.tags === undefined ? row.tags : checkTags(patch.tags);
    // 말하기 속도도 설정이다: 대본 작업이 도는 중에 바꾸면 저장하는 판과 화면의 속도가 어긋난다
    const settingsChanged = category !== row.category || targetSec !== row.targetSec || speechRate !== row.speechRate;
    if (settingsChanged) {
      decideSettings(readSnapshot(this.deps.db, this.deps.jobs, id));
    }
    const styled = voice !== row.voice || look !== row.look || music !== row.music;
    if (!settingsChanged && !styled && name === row.name && JSON.stringify(tags) === JSON.stringify(row.tags)) {
      return row;
    }
    const updated = this.deps.db
      .update(project)
      .set({ name, category, targetSec, speechRate, voice, look, music, tags })
      .where(eq(project.id, id))
      .returning()
      .get();
    this.deps.records.publish({ projectId: id, what: 'project' });
    return updated;
  }

  /** 자동 진행 설정과 재생목록 이름을 고친다. 주지 않은 것은 그대로 둔다. 이미 넣은 작업에는 닿지 않는다. */
  setLectureSettings(id: number, patch: Partial<LectureSettings>): ProjectRow {
    const row = this.get(id);
    const updated = this.deps.db
      .update(project)
      .set({
        approveTopics: patch.approveTopics ?? row.approveTopics,
        approveScripts: patch.approveScripts ?? row.approveScripts,
        checkContent: patch.checkContent ?? row.checkContent,
        checkVideo: patch.checkVideo ?? row.checkVideo,
        autoUpload: patch.autoUpload ?? row.autoUpload,
        approvePublish: patch.approvePublish ?? row.approvePublish,
        makeShorts: patch.makeShorts ?? row.makeShorts,
        course: patch.course === undefined ? row.course : patch.course,
        // 이름을 정했으면 추천은 쓰임을 다했다
        ...(patch.course === undefined ? {} : { nameIdeas: null }),
      })
      .where(eq(project.id, id))
      .returning()
      .get();
    this.deps.records.publish({ projectId: id, what: 'project' });
    return updated;
  }

  /** 추천받은 이름을 골랐다: 프로젝트와 재생목록이 같은 이름을 쓴다. */
  nameAs(id: number, name: string): void {
    this.get(id);
    this.deps.db
      .update(project)
      .set({ name: cleanName(name), course: null, nameIdeas: null })
      .where(eq(project.id, id))
      .run();
    this.deps.records.publish({ projectId: id, what: 'project' });
  }

  /** AI 가 추천한 재생목록 이름을 남긴다(맞춤 도구 `save_playlist_names`). */
  saveNameIdeas(id: number, ideas: readonly NameIdea[]): void {
    this.get(id);
    this.deps.db
      .update(project)
      .set({ nameIdeas: [...ideas] })
      .where(eq(project.id, id))
      .run();
    this.deps.records.publish({ projectId: id, what: 'project' });
  }

  /** 제작 방식을 고른다. 마친 프로젝트면 다시 연다. */
  setProduction(id: number, production: Production): void {
    this.get(id);
    this.deps.db.update(project).set({ production, closed: false }).where(eq(project.id, id)).run();
    this.deps.records.publish({ projectId: id, what: 'project' });
  }

  /** 업로드하지 않고 마치거나(true) 다시 연다(false). */
  setClosed(id: number, closed: boolean): void {
    this.get(id);
    this.deps.db.update(project).set({ closed }).where(eq(project.id, id)).run();
    this.deps.records.publish({ projectId: id, what: 'project' });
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

/** 상태 기계가 거절하면 그 이유, 받으면 null. */
function refusal(check: () => void): string | null {
  try {
    check();
    return null;
  } catch (e) {
    if (e instanceof TransitionError) {
      return e.message;
    }
    throw e;
  }
}

function cleanCategory(value: Category | null): Category | null {
  if (value !== null && !(CATEGORIES as readonly string[]).includes(value)) {
    throw new InputError(`분류는 ${CATEGORIES.map((c) => CATEGORY_LABELS[c]).join(', ')} 중에서 고르세요.`);
  }
  return value;
}

function cleanTarget(value: number | null): number | null {
  if (value === null) {
    return null;
  }
  if (!Number.isInteger(value)) {
    throw new InputError('목표 길이(초)는 정수로 주세요.');
  }
  if (value < TARGET_MIN_SEC || value > TARGET_MAX_SEC) {
    throw new InputError(`목표 길이는 ${TARGET_MIN_SEC / 60}분부터 ${TARGET_MAX_SEC / 60}분까지입니다.`);
  }
  return value;
}

function cleanSpeechRate(value: number | null): number | null {
  if (value === null) {
    return null;
  }
  const checked = checkSpeechRate(value);
  if (!checked.ok) {
    throw new InputError(checked.reason);
  }
  return checked.rate;
}

export function cleanVoice(value: string | null): string | null {
  if (value !== null && voiceInfo(value) === null) {
    throw new InputError('목소리는 화면의 목록에서 고르세요.');
  }
  return value;
}

function cleanLook(value: string): LookName {
  if (!isLook(value)) {
    throw new InputError('색은 화면의 목록에서 고르세요.');
  }
  return value;
}

export function cleanMusic(value: string): MusicName {
  if (!isMusic(value)) {
    throw new InputError('음악은 화면의 목록에서 고르세요.');
  }
  return value;
}

function checkTags(value: readonly string[]): readonly string[] {
  const checked = cleanTags(value);
  if (!checked.ok) {
    throw new InputError(checked.reason);
  }
  return checked.tags;
}

function cleanName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean === '') {
    throw new InputError('프로젝트 이름을 넣으세요.');
  }
  if ([...clean].length > PROJECT_NAME_MAX_CHARS) {
    throw new InputError(`프로젝트 이름은 ${PROJECT_NAME_MAX_CHARS}자까지입니다.`);
  }
  return clean;
}
