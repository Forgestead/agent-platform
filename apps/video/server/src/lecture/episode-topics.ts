import { rmSync } from 'node:fs';
import { join } from 'node:path';

import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { eq, inArray } from 'drizzle-orm';

import { EPISODE_BUSY, EPISODE_MAX_SEC, EPISODE_MIN_SEC, type EpisodeTopic } from '../api/lecture.ts';
import { TOPIC_TARGET_SEC, TOPIC_TEXT_MAX } from '../api/playlist.ts';
import { JOB_KIND_LABELS } from '../api/stage-data.ts';
import type { AssetService } from '../asset/asset-service.ts';
import { episode, type EpisodeRow } from '../db/schema.ts';
import { activeJobsOf } from '../jobs/views.ts';
import { TransitionError } from '../stage/machine.ts';
import { EpisodePublish, type EpisodePublishDeps } from './episode-publish.ts';
import { episodeDir } from './episode-view.ts';
import { groupOf, type GroupService, type TopicsJobInput } from './group-service.ts';

export interface EpisodeTopicsDeps extends EpisodePublishDeps {
  readonly jobs: JobStore;
  readonly assets: AssetService;
  readonly groups: GroupService;
}

/** 직접 적은 주제의 첫 제목 길이. 제목은 이야기를 짤 때 AI 가 추천한 것으로 바뀐다. */
const TITLE_MAX = 80;

/** 재생목록에 영상을 더하고 빼는 일: 자료를 묶음으로 나누기, 주제 직접 적기, 완성 파일 넣기, 지우기. */
export abstract class EpisodeTopics extends EpisodePublish {
  constructor(protected override readonly deps: EpisodeTopicsDeps) {
    super(deps);
  }

  /**
   * 묶음의 자료를 영상으로 나누기 시작한다. `assetIds` 를 주면 앞의 영상은 두고 그 자료의 영상만 더한다.
   * 주지 않으면 처음부터 나누고, 그때는 아직 아무것도 만들지 않은 묶음이어야 한다.
   */
  splitGroup(groupId: number, assetIds: readonly number[] = []): Job {
    const group = this.deps.groups.get(groupId);
    const assets = this.deps.groups.assetsOf(groupId);
    if (assets.length === 0) {
      throw new TransitionError('자료를 먼저 넣으세요.');
    }
    if (assetIds.some((id) => !assets.some((a) => a.id === id))) {
      throw new InputError('이 묶음에 없는 자료입니다.');
    }
    this.assertNotSplitting(groupId);
    const mine = this.ofGroup(group.projectId, groupId);
    if (assetIds.length === 0 && mine.some((e) => EPISODE_BUSY.has(e.status))) {
      throw new TransitionError('이 묶음의 작업이 아직 실행 중입니다. 끝난 뒤 다시 하세요.');
    }
    if (assetIds.length === 0 && mine.some(started)) {
      throw new TransitionError('대본이나 영상이 있는 묶음은 다시 나눌 수 없습니다.');
    }
    return this.deps.submit('TOPICS', String(group.projectId), `주제 나누기: ${group.name}`, {
      groupId,
      ...(assetIds.length === 0 ? {} : { assetIds }),
    } satisfies TopicsJobInput);
  }

  /** 묶음을 고르지 않고 나눈다: 아직 묶음에 넣지 않은 자료로 새 묶음을 만들어 나누고, 없으면 마지막 묶음을 다시 나눈다. */
  startTopics(projectId: number): Job {
    this.deps.projects.get(projectId);
    const group = this.deps.groups.fromLoose(projectId);
    if (group === null) {
      throw new TransitionError('자료를 먼저 넣으세요.');
    }
    return this.splitGroup(group.id);
  }

  /** 주제 나누기의 결과를 묶음에 넣는다(맞춤 도구 `save_topics`). `append` 가 아니면 앞에 나눈 것을 바꾼다. */
  saveTopics(groupId: number, topics: readonly EpisodeTopic[], append = false): EpisodeRow[] {
    const { projectId } = this.deps.groups.get(groupId);
    const old = append ? [] : this.ofGroup(projectId, groupId);
    if (old.some(started)) {
      throw new TransitionError('대본이나 영상이 있는 묶음은 다시 나눌 수 없습니다.');
    }
    const rows = this.deps.db.transaction((tx) => {
      if (old.length > 0) {
        tx.delete(episode)
          .where(
            inArray(
              episode.id,
              old.map((e) => e.id),
            ),
          )
          .run();
      }
      const used = tx.select({ number: episode.number }).from(episode).where(eq(episode.projectId, projectId)).all();
      const from = Math.max(0, ...used.map((e) => e.number)) + 1;
      return topics.map((t, i) =>
        tx
          .insert(episode)
          .values({ projectId, groupId, number: from + i, ...t, covers: [...t.covers], status: 'PLANNED' })
          .returning()
          .get(),
      );
    });
    this.deps.groups.setWaiting(groupId, this.deps.projects.get(projectId).approveTopics);
    this.deps.records.publish({ projectId, what: 'episode' });
    return rows;
  }

  /** 주제 나누기가 끝났다. 주제 승인을 켜지 않았으면 새로 나눈 영상의 대본, 화면 작업을 넣는다. */
  afterTopics(projectId: number, added: readonly number[], topicsJobId: number): void {
    if (!this.deps.projects.get(projectId).approveTopics) {
      this.writeAll(projectId, added, topicsJobId);
    }
  }

  /**
   * 주제를 승인했다(또는 자동): 아직 쓰지 않은 영상의 대본, 화면 작업을 넣는다. `ids` 를 주면 그중에서만 한다.
   * `topicsJobId` 는 자동 이음에서 지금 끝나 가는 주제 나누기 작업이다(돌고 있는 작업으로 치지 않는다).
   */
  writeAll(projectId: number, ids: readonly number[] | null = null, topicsJobId: number | null = null): Job[] {
    const todo = this.list(projectId).filter(
      (e) => (ids === null || ids.includes(e.id)) && !started(e) && (e.status === 'PLANNED' || e.status === 'FAILED'),
    );
    if (todo.length === 0) {
      throw new TransitionError('대본을 쓸 영상이 없습니다.');
    }
    const jobs = todo.map((e) => this.write(e.id, { topicsJobId, auto: topicsJobId !== null }));
    for (const groupId of new Set(todo.flatMap((e) => (e.groupId === null ? [] : [e.groupId])))) {
      this.deps.groups.setWaiting(groupId, false);
    }
    return jobs;
  }

  /** 고르기를 기다리는 묶음의 영상 모두를 만든다. 그런 묶음이 없으면 아직 쓰지 않은 영상 모두다. */
  writeWaiting(projectId: number): Job[] {
    const waiting = this.deps.groups.list(projectId).filter((g) => g.waiting);
    const ids = this.list(projectId)
      .filter((e) => waiting.some((g) => g.id === e.groupId))
      .map((e) => e.id);
    return this.writeAll(projectId, waiting.length === 0 ? null : ids);
  }

  /** 재생목록 이름 추천을 시작한다. */
  suggestNames(projectId: number): Job {
    this.deps.projects.get(projectId);
    if (this.list(projectId).length === 0) {
      throw new TransitionError('영상을 추가한 뒤 추천받을 수 있습니다.');
    }
    if (activeJobsOf(this.deps.jobs, projectId).some((j) => j.kind === 'NAMES')) {
      throw new TransitionError('재생목록 이름을 이미 추천받고 있습니다.');
    }
    return this.deps.submit('NAMES', String(projectId), JOB_KIND_LABELS.NAMES, {});
  }

  /** 나눈 영상에서 만들 것을 골랐다. 고르지 않은 영상은 주제만 정한 채로 남아 나중에 만들거나 뺄 수 있다. */
  pick(groupId: number, ids: readonly number[]): Job[] {
    const { projectId } = this.deps.groups.get(groupId);
    this.assertNotSplitting(groupId);
    const mine = this.ofGroup(projectId, groupId).map((e) => e.id);
    if (ids.some((id) => !mine.includes(id))) {
      throw new InputError('이 묶음에 없는 영상입니다.');
    }
    const jobs = ids.length === 0 ? [] : this.writeAll(projectId, ids);
    this.deps.groups.setWaiting(groupId, false);
    return jobs;
  }

  /** 사람이 적은 주제로 영상을 더한다. 제목은 이야기를 짤 때 AI 가 추천한다. */
  addTopic(projectId: number, text: string): EpisodeRow {
    const project = this.deps.projects.get(projectId);
    const note = text.trim();
    if (note === '') {
      throw new InputError('주제를 입력하세요.');
    }
    if ([...note].length > TOPIC_TEXT_MAX) {
      throw new InputError(`주제는 ${TOPIC_TEXT_MAX}자까지입니다.`);
    }
    return this.add(projectId, {
      title: cut(note.split('\n')[0]!),
      goal: note,
      note,
      targetSec: Math.min(EPISODE_MAX_SEC, Math.max(EPISODE_MIN_SEC, project.targetSec ?? TOPIC_TARGET_SEC)),
    });
  }

  /** 사람이 만든 완성 파일로 영상을 더한다. 제목은 파일 이름에서 따고, 공개 준비에서 고친다. */
  addOwn(projectId: number, file: string): EpisodeRow {
    const title = cut(file.replace(/\.[^.]+$/, '').replace(/[_\s]+/g, ' '));
    return this.add(projectId, { title: title === '' ? '새 영상' : title, goal: title, note: null, targetSec: TOPIC_TARGET_SEC });
  }

  /** 아직 아무것도 만들지 않은 영상을 재생목록에서 뺀다. */
  removeEpisode(id: number): void {
    const row = this.get(id);
    this.assertNotBusy(row);
    if (row.youtubeId !== null) {
      throw new TransitionError('유튜브에 올린 영상은 먼저 유튜브에서 삭제하세요.');
    }
    this.drop([row]);
  }

  /** 묶음을 자료, 영상과 함께 지운다. 유튜브에 올린 영상이 있거나 작업이 돌면 거절한다. */
  removeGroup(groupId: number): void {
    const { projectId } = this.deps.groups.get(groupId);
    this.assertNotSplitting(groupId);
    const rows = this.ofGroup(projectId, groupId);
    if (rows.some((e) => EPISODE_BUSY.has(e.status) || e.short?.state === 'MAKING')) {
      throw new TransitionError('이 묶음의 작업이 아직 실행 중입니다. 끝난 뒤 다시 하세요.');
    }
    if (rows.some((e) => e.youtubeId !== null)) {
      throw new TransitionError('유튜브에 올린 영상이 있는 묶음은 삭제할 수 없습니다.');
    }
    this.drop(rows);
    this.deps.groups.remove(groupId);
  }

  /** 이 묶음을 나누는 작업이 줄에 있거나 돈다면 409(영상의 행이 바뀐다). `topicsJobId` 는 지금 끝나 가는 작업(치지 않는다). */
  protected assertNotSplitting(groupId: number | null, topicsJobId: number | null = null): void {
    if (groupId === null) {
      return;
    }
    const { projectId } = this.deps.groups.get(groupId);
    if (activeJobsOf(this.deps.jobs, projectId).some((j) => j.kind === 'TOPICS' && j.id !== topicsJobId && groupOf(j) === groupId)) {
      throw new TransitionError('주제 나누기가 실행 중입니다. 끝난 뒤 다시 하세요.');
    }
  }

  private ofGroup(projectId: number, groupId: number): EpisodeRow[] {
    return this.list(projectId).filter((e) => e.groupId === groupId);
  }

  protected nextNumber(projectId: number): number {
    return Math.max(0, ...this.list(projectId).map((e) => e.number)) + 1;
  }

  private add(projectId: number, values: Pick<EpisodeRow, 'title' | 'goal' | 'note' | 'targetSec'>): EpisodeRow {
    const row = this.deps.db
      .insert(episode)
      .values({ projectId, number: this.nextNumber(projectId), covers: [], status: 'PLANNED', ...values })
      .returning()
      .get();
    this.deps.records.publish({ projectId, what: 'episode', id: row.id });
    return row;
  }

  private drop(rows: readonly EpisodeRow[]): void {
    for (const row of rows) {
      this.deps.db.delete(episode).where(eq(episode.id, row.id)).run();
      // 번호를 다시 쓸 수 있으므로 옛 결과를 남기지 않는다
      rmSync(join(this.deps.projects.dirOf(row.projectId), episodeDir(row.number)), { recursive: true, force: true });
      this.deps.records.publish({ projectId: row.projectId, what: 'episode', id: row.id });
    }
  }
}

/** 대본이나 영상이 있다. */
function started(e: EpisodeRow): boolean {
  return e.visual !== null || e.videoSec !== null || e.youtubeId !== null;
}

function cut(text: string): string {
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, TITLE_MAX).join('');
}
