import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { and, asc, desc, eq, isNotNull } from 'drizzle-orm';

import type { EpisodeTopic, EpisodeView, Privacy } from '../api/lecture.ts';
import type { JobKind, PlanData, ScriptData } from '../api/stage-data.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { VideoDatabase } from '../db/open.ts';
import { episode, type EpisodeRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { activeJobsOf } from '../jobs/views.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { Chapter } from '../render/captions.ts';
import { TransitionError } from '../stage/machine.ts';
import type { StageService } from '../stage/stage-service.ts';
import { episodeName, episodeView } from './episode-view.ts';

/** 편 작업의 입력. 주제 나누기는 입력이 없다. */
export interface EpisodeJobInput {
  readonly episodeId: number;
}

/** 작업 제목: `2편 유튜브 업로드: 제목`, 대본으로 만든 영상이면 `유튜브 업로드: 제목`. */
function jobTitle(row: EpisodeRow, what: string): string {
  return `${row.source === 'SCRIPT' ? '' : `${row.number}편 `}${what}: ${row.title}`;
}

export interface EpisodeDeps {
  readonly db: VideoDatabase['db'];
  readonly jobs: JobStore;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  /** 승인한 기획과 대본(영상 하나를 만드는 바탕). */
  readonly stages: Pick<StageService, 'approved'>;
  readonly records: RecordEvents;
  readonly submit: (kind: JobKind, scope: string, title: string, input: unknown) => Job;
  /** 도는 작업을 중단한다(채팅이 만드는 중인 편을 고칠 때 옛 화면의 렌더). */
  readonly abortJob: (id: number) => boolean;
  /** 유튜브를 연결했는가(영상이 나온 뒤 자동 올리기). 없으면 자동으로 올리지 않는다. */
  readonly youtubeReady?: () => boolean;
}

const LECTURE_KINDS: readonly string[] = ['TOPICS', 'EPISODE', 'RENDER', 'UPLOAD'];
const EPISODE_JOB_KINDS: readonly string[] = ['EPISODE', 'RENDER', 'UPLOAD'];

/**
 * 강의 영상의 편(설계 `docs/specs/2026-12-21-lecture-video.md`). 노트 -> 주제 나누기 -> 편마다 화면 설계 -> 렌더.
 * 자동 진행 설정(`project.approveTopics`, `approveScripts`)이 꺼져 있으면 앞 작업이 끝날 때 다음 작업을 넣는다
 * (`afterTopics`, `afterWrite`, 처리기가 부른다).
 */
export class EpisodeService {
  constructor(private readonly deps: EpisodeDeps) {}

  list(projectId: number): EpisodeRow[] {
    return this.deps.db.select().from(episode).where(eq(episode.projectId, projectId)).orderBy(asc(episode.number)).all();
  }

  /** 유튜브에 업로드한 편 모두(새로 업로드한 것부터). */
  uploadedList(): EpisodeRow[] {
    return this.deps.db
      .select()
      .from(episode)
      .where(isNotNull(episode.youtubeId))
      .orderBy(desc(episode.uploadedAt), desc(episode.id))
      .all();
  }

  get(id: number): EpisodeRow {
    const row = this.deps.db.select().from(episode).where(eq(episode.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`편을 찾을 수 없습니다(#${id}).`);
    }
    return row;
  }

  view(row: EpisodeRow): EpisodeView {
    return episodeView(row);
  }

  /** 주제 나누기를 시작한다. 정리 노트(설명 md, txt)가 하나는 있어야 하고, 강의 작업이 돌고 있으면 안 된다. */
  startTopics(projectId: number): Job {
    this.deps.projects.get(projectId);
    if (this.deps.assets.list(projectId, 'BRIEF').length === 0) {
      throw new TransitionError('정리 노트(md, txt)를 먼저 올리세요.');
    }
    this.assertIdle(projectId);
    if (this.scriptEpisode(projectId) !== null) {
      throw new TransitionError('대본으로 만든 영상이 있는 프로젝트입니다. 여러 편으로 나누려면 새 프로젝트를 만드세요.');
    }
    if (this.list(projectId).some((e) => e.visual !== null)) {
      throw new TransitionError('대본, 화면을 쓴 편이 있어 주제를 다시 나눌 수 없습니다.');
    }
    return this.deps.submit('TOPICS', String(projectId), '주제 나누기', {});
  }

  /** 주제 나누기 결과로 편 목록을 바꾼다(맞춤 도구 `save_topics`). 화면 설계가 있는 편이 있으면 거절한다. */
  replaceTopics(projectId: number, topics: readonly EpisodeTopic[]): EpisodeRow[] {
    const rows = this.deps.db.transaction((tx) => {
      const current = tx.select().from(episode).where(eq(episode.projectId, projectId)).all();
      if (current.some((e) => e.visual !== null)) {
        throw new TransitionError('대본, 화면을 쓴 편이 있어 주제를 다시 나눌 수 없습니다.');
      }
      tx.delete(episode).where(eq(episode.projectId, projectId)).run();
      return topics.map((t, i) =>
        tx
          .insert(episode)
          .values({ projectId, number: i + 1, ...t, covers: [...t.covers], status: 'PLANNED' })
          .returning()
          .get(),
      );
    });
    this.deps.records.publish({ projectId, what: 'episode' });
    return rows;
  }

  /** 주제 나누기가 끝났다. 주제 승인을 켜지 않았으면 모든 편의 대본, 화면 작업을 넣는다. */
  afterTopics(projectId: number, topicsJobId: number): void {
    if (!this.deps.projects.get(projectId).approveTopics) {
      this.writeAll(projectId, topicsJobId);
    }
  }

  /**
   * 주제를 승인했다(또는 자동): 아직 쓰지 않은 편 모두의 대본, 화면 작업을 넣는다.
   * `topicsJobId` 는 자동 이음에서 지금 끝나 가는 주제 나누기 작업이다(돌고 있는 작업으로 치지 않는다).
   */
  writeAll(projectId: number, topicsJobId: number | null = null): Job[] {
    const todo = this.list(projectId).filter((e) => e.status === 'PLANNED' || (e.status === 'FAILED' && e.visual === null));
    if (todo.length === 0) {
      throw new TransitionError('대본, 화면을 쓸 편이 없습니다. 주제를 먼저 나누세요.');
    }
    return todo.map((e) => this.write(e.id, topicsJobId));
  }

  /** 승인한 대본으로 만드는(또는 완성 파일을 넣은) 영상. 없으면 null. */
  scriptEpisode(projectId: number): EpisodeRow | null {
    return this.list(projectId).find((e) => e.source === 'SCRIPT') ?? null;
  }

  /** 대본을 승인하지 않았으면 409. */
  assertScript(projectId: number): void {
    this.approvedScript(projectId);
  }

  private approvedScript(projectId: number) {
    const plan = this.deps.stages.approved(projectId, 'PLAN');
    const script = this.deps.stages.approved(projectId, 'SCRIPT');
    if (plan === null || script === null) {
      throw new TransitionError('대본을 승인한 뒤 만들 수 있습니다.');
    }
    return { plan, script };
  }

  /** 대본으로 만들 영상의 행을 지금 승인한 기획과 대본에 맞춘다(없으면 만든다). */
  ensureScriptEpisode(projectId: number): EpisodeRow {
    const { plan, script } = this.approvedScript(projectId);
    const p = plan.data as PlanData;
    const s = script.data as ScriptData;
    const values = {
      title: p.title,
      goal: p.goal,
      covers: s.sections.map((x) => x.name),
      // 내레이션은 승인한 대본 그대로라 배정한 초가 아니라 읽는 시간에 맞춘다
      targetSec: Math.max(1, Math.round(s.readingTotalSec)),
      scriptVersion: script.version,
    };
    const found = this.scriptEpisode(projectId);
    if (found !== null) {
      this.update(found, values);
      return this.get(found.id);
    }
    const number = Math.max(0, ...this.list(projectId).map((e) => e.number)) + 1;
    const row = this.deps.db
      .insert(episode)
      .values({ projectId, number, ...values, source: 'SCRIPT', status: 'PLANNED' })
      .returning()
      .get();
    this.deps.records.publish({ projectId, what: 'episode', id: row.id });
    return row;
  }

  /** 편 하나의 대본, 화면 작업을 넣는다(다시 쓰기도 같다). 대본으로 만드는 영상이면 지금 승인한 대본을 쓴다. */
  write(id: number, topicsJobId: number | null = null): Job {
    const before = this.get(id);
    this.assertNotBusy(before, topicsJobId);
    const row = before.source === 'SCRIPT' ? this.ensureScriptEpisode(before.projectId) : before;
    const job = this.deps.submit('EPISODE', String(row.projectId), jobTitle(row, row.source === 'SCRIPT' ? '화면 구성' : '대본 작성'), {
      episodeId: id,
    } satisfies EpisodeJobInput);
    this.update(row, { status: 'WRITING', jobId: job.id, error: null });
    return job;
  }

  /** 화면 설계를 저장한다(맞춤 도구 `save_episode_visual`). */
  saveVisual(id: number, visual: EpisodeVisual): void {
    const row = this.get(id);
    this.update(row, { visual, status: 'WRITTEN', error: null, videoSec: null, ownFile: null });
  }

  /**
   * 채팅의 부분 수정을 저장한다. 영상을 만드는 중이면 그 작업을 멈춘다(옛 화면이다). 다시 만들기는 `afterChatEdit` 이 한다.
   * 쓰는 중이거나 올리는 중이면 받지 않는다.
   */
  editVisual(id: number, visual: EpisodeVisual): void {
    const row = this.editable(id);
    // 상태를 먼저 바꾼다: 멈춘 렌더 작업의 끝(`finishFromJob`)이 이 편을 실패로 돌리지 않게 작업 번호를 뗀다
    this.update(row, { visual, status: 'WRITTEN', error: null, videoSec: null, ownFile: null, jobId: null });
    if (row.status === 'RENDERING' && row.jobId !== null) {
      this.deps.abortJob(row.jobId);
    }
  }

  /** 채팅이 지금 고칠 수 있는 편. 아니면 이유를 던진다. */
  editable(id: number): EpisodeRow & { visual: EpisodeVisual } {
    const row = this.get(id);
    if (row.status === 'WRITING' || row.status === 'UPLOADING') {
      throw new TransitionError(`${episodeName(row)} 작업(#${row.jobId})이 아직 실행 중입니다.`);
    }
    if (row.visual === null) {
      throw new TransitionError(`${episodeName(row)}은 아직 대본, 화면이 없습니다.`);
    }
    return row as EpisodeRow & { visual: EpisodeVisual };
  }

  /** 채팅 차례가 끝났다: 고친 편을 다시 만든다(대본 승인을 켰으면 기다린다). 그사이 사람이 만들기를 눌렀으면 그대로 둔다. */
  afterChatEdit(id: number): void {
    if (this.get(id).status === 'WRITTEN') {
      this.afterWrite(id);
    }
  }

  /** 대본, 화면 작업이 끝났다. 대본 승인을 켜지 않았으면 렌더 작업을 넣는다. */
  afterWrite(id: number): void {
    const row = this.get(id);
    if (!this.deps.projects.get(row.projectId).approveScripts && row.visual !== null) {
      this.render(id);
    }
  }

  /** 렌더 작업을 넣는다(대본 승인도 이것이다). */
  render(id: number): Job {
    const row = this.get(id);
    if (row.visual === null) {
      throw new TransitionError(`${episodeName(row)}은 아직 대본, 화면이 없습니다.`);
    }
    this.assertNotBusy(row);
    const job = this.deps.submit('RENDER', String(row.projectId), jobTitle(row, '영상 생성'), {
      episodeId: id,
    } satisfies EpisodeJobInput);
    this.update(row, { status: 'RENDERING', jobId: job.id, error: null });
    return job;
  }

  /**
   * 렌더가 끝났다. 이미 올린 편이면 유튜브 기록은 남기고 상태만 「영상 완료」로 둔다(다시 올릴지는 사람이 정한다).
   * 아직 올리지 않았고 자동 올리기가 켜져 있으며 유튜브를 연결했으면 올리기 작업을 넣는다.
   */
  rendered(id: number, seconds: number, chapters: readonly Chapter[] = []): void {
    const row = this.get(id);
    this.update(row, { status: 'RENDERED', videoSec: seconds, chapters: [...chapters], ownFile: null, error: null });
    this.autoUpload(row);
  }

  /** 완성 파일을 넣을 수 있는 편. 작업이 돌고 있으면 409. */
  assertOwnVideo(id: number): EpisodeRow {
    const row = this.get(id);
    this.assertNotBusy(row);
    return row;
  }

  /** 사람이 만든 완성 파일을 넣었다(`upload/own-video.ts`). 만든 영상과 같은 길로 업로드한다. */
  ownVideoSet(id: number, file: string, seconds: number): void {
    const row = this.assertOwnVideo(id);
    this.update(row, { status: 'RENDERED', videoSec: seconds, ownFile: file, chapters: [], jobId: null, error: null });
    this.autoUpload(row);
  }

  private autoUpload(row: EpisodeRow): void {
    const auto = this.deps.projects.get(row.projectId).autoUpload && (this.deps.youtubeReady?.() ?? false);
    if (auto && row.youtubeId === null) {
      this.upload(row.id, row.jobId);
    }
  }

  /** 유튜브 올리기 작업을 넣는다(다시 올리기도 같다: 새 영상이 생긴다). `renderJobId` 는 자동 이음의 렌더 작업. */
  upload(id: number, renderJobId: number | null = null): Job {
    const row = this.get(id);
    if (row.videoSec === null) {
      throw new TransitionError(row.source === 'SCRIPT' ? '업로드할 영상이 아직 없습니다.' : `${row.number}편은 아직 영상이 없습니다.`);
    }
    if (row.status === 'WRITING' || row.status === 'UPLOADING' || (row.status === 'RENDERING' && row.jobId !== renderJobId)) {
      throw new TransitionError(`${episodeName(row)} 작업이 아직 실행 중입니다.`);
    }
    const job = this.deps.submit('UPLOAD', String(row.projectId), jobTitle(row, '유튜브 업로드'), {
      episodeId: id,
    } satisfies EpisodeJobInput);
    this.update(row, { status: 'UPLOADING', jobId: job.id, error: null });
    return job;
  }

  /** 올리기가 끝났다(비공개). */
  uploaded(id: number, videoId: string, thumbnailError: string | null): void {
    this.update(this.get(id), {
      status: 'UPLOADED',
      youtubeId: videoId,
      youtubePrivacy: 'private',
      uploadedAt: new Date(),
      thumbnailError,
      error: null,
    });
  }

  /** 유튜브에서 공개 범위를 바꾼 뒤 기록한다. */
  privacyChanged(id: number, privacy: Privacy): void {
    this.update(this.get(id), { youtubePrivacy: privacy });
  }

  /** 썸네일을 다시 넣었다(또는 실패 이유). */
  thumbnailSet(id: number, error: string | null): void {
    this.update(this.get(id), { thumbnailError: error });
  }

  /** 올린 편: 공개 범위나 제목을 고칠 수 있는가. */
  uploadedRow(id: number): EpisodeRow & { youtubeId: string } {
    const row = this.get(id);
    if (row.youtubeId === null) {
      throw new TransitionError(`${episodeName(row)}은 아직 유튜브에 올리지 않았습니다.`);
    }
    return row as EpisodeRow & { youtubeId: string };
  }

  /**
   * 편 작업이 어떻게 끝났든(실패, 중단, 줄에서 중단) 편 상태를 맞춘다. 완료는 처리기가 이미 맞췄다.
   * 실패하면 화면 설계가 있으면 `WRITTEN` 으로 돌리지 않고 `FAILED` 와 이유를 남긴다(다시 하기 단추가 보인다).
   */
  finishFromJob(job: Job): void {
    if (!EPISODE_JOB_KINDS.includes(job.kind) || job.status === 'DONE') {
      return;
    }
    const id = (job.input as Partial<EpisodeJobInput> | null)?.episodeId;
    const row = id === undefined ? undefined : this.deps.db.select().from(episode).where(eq(episode.id, id)).get();
    if (row === undefined || row.jobId !== job.id) {
      return;
    }
    const reason = job.status === 'ABORTED' ? '멈췄습니다.' : (job.error ?? '실패했습니다.');
    this.update(row, { status: 'FAILED', error: reason });
  }

  /** 강의 작업(주제 나누기, 편 작업)이 줄에 있거나 돈다면 409. */
  private assertIdle(projectId: number): void {
    if (activeJobsOf(this.deps.jobs, projectId).some((j) => LECTURE_KINDS.includes(j.kind))) {
      throw new TransitionError('강의 작업이 아직 실행 중입니다. 끝난 뒤 다시 하세요.');
    }
  }

  private assertNotBusy(row: EpisodeRow, topicsJobId: number | null = null): void {
    if (row.status === 'WRITING' || row.status === 'RENDERING' || row.status === 'UPLOADING') {
      throw new TransitionError(`${episodeName(row)} 작업이 아직 실행 중입니다.`);
    }
    const splitting = activeJobsOf(this.deps.jobs, row.projectId).some((j) => j.kind === 'TOPICS' && j.id !== topicsJobId);
    if (splitting) {
      throw new TransitionError('주제 나누기가 실행 중입니다. 끝난 뒤 다시 하세요.');
    }
  }

  private update(row: EpisodeRow, patch: Partial<Omit<EpisodeRow, 'id' | 'projectId'>>): void {
    this.deps.db
      .update(episode)
      .set(patch)
      .where(and(eq(episode.id, row.id), eq(episode.projectId, row.projectId)))
      .run();
    this.deps.records.publish({ projectId: row.projectId, what: 'episode', id: row.id });
  }
}
