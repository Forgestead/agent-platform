import type { Job } from '@forgestead/agent-core/jobs/schema.ts';
import type { JobStore } from '@forgestead/agent-core/jobs/store.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { GROUP_NAME_MAX, groupNameFrom, type GroupView } from '../api/playlist.ts';
import type { AssetService } from '../asset/asset-service.ts';
import type { VideoDatabase } from '../db/open.ts';
import { asset, type AssetRow, episode, project, setting, videoGroup, type VideoGroupRow } from '../db/schema.ts';
import { NotFoundError } from '../errors.ts';
import type { RecordEvents } from '../events/record-events.ts';
import { scopeOf } from '../jobs/views.ts';
import type { ProjectService } from '../project/project-service.ts';

/** 주제 나누기 작업의 입력. */
export interface TopicsJobInput {
  readonly groupId: number;
  /** 이미 있는 묶음에 더한 자료. 있으면 앞의 영상은 두고 이 자료의 영상만 더한다. */
  readonly assetIds?: readonly number[];
}

export interface GroupDeps {
  readonly db: VideoDatabase['db'];
  readonly jobs: JobStore;
  readonly projects: ProjectService;
  readonly assets: AssetService;
  readonly records: RecordEvents;
}

/** 묶음이 없던 때의 영상을 한 번 묶었다는 표시. */
const ADOPTED = 'groups.adopted';

/** 묶음: 자료를 한 번 넣은 것. 유튜브에는 보이지 않고, 재생목록의 차례가 묶음을 따른다. */
export class GroupService {
  constructor(private readonly deps: GroupDeps) {}

  get(id: number): VideoGroupRow {
    const row = this.deps.db.select().from(videoGroup).where(eq(videoGroup.id, id)).get();
    if (row === undefined) {
      throw new NotFoundError(`묶음을 찾을 수 없습니다(#${id}).`);
    }
    return row;
  }

  /** 먼저 만든 것부터. */
  list(projectId: number): VideoGroupRow[] {
    return this.deps.db.select().from(videoGroup).where(eq(videoGroup.projectId, projectId)).orderBy(asc(videoGroup.id)).all();
  }

  views(projectId: number): GroupView[] {
    const assets = this.deps.assets.list(projectId);
    // 새것부터
    const jobs = this.deps.jobs.list({ scope: scopeOf(projectId), kinds: ['TOPICS'] });
    return this.list(projectId).map((g) => {
      const last = jobs.find((j) => groupOf(j) === g.id);
      return {
        id: g.id,
        name: g.name,
        assets: assets.filter((a) => a.groupId === g.id).map((a) => ({ id: a.id, file: a.file })),
        waiting: g.waiting,
        splitting: last?.status === 'QUEUED' || last?.status === 'RUNNING',
        error: last?.status === 'FAILED' ? (last.error ?? '실패했습니다.') : last?.status === 'ABORTED' ? '멈췄습니다.' : null,
      };
    });
  }

  create(projectId: number, name: string): VideoGroupRow {
    this.deps.projects.get(projectId);
    const row = this.deps.db
      .insert(videoGroup)
      .values({ projectId, name: cleanName(name) })
      .returning()
      .get();
    this.changed(projectId, row.id);
    return row;
  }

  rename(id: number, name: string): VideoGroupRow {
    const row = this.get(id);
    const updated = this.deps.db
      .update(videoGroup)
      .set({ name: cleanName(name) })
      .where(eq(videoGroup.id, id))
      .returning()
      .get();
    this.changed(row.projectId, id);
    return updated;
  }

  /** 나눈 영상을 사람이 골라야 하는가. */
  setWaiting(id: number, waiting: boolean): void {
    const row = this.get(id);
    if (row.waiting !== waiting) {
      this.deps.db.update(videoGroup).set({ waiting }).where(eq(videoGroup.id, id)).run();
      this.changed(row.projectId, id);
    }
  }

  /** 묶음과 그 자료를 지운다. 영상은 `EpisodeService.removeGroup` 이 먼저 정리한다. */
  remove(id: number): void {
    const row = this.get(id);
    for (const a of this.assetsOf(id)) {
      this.deps.assets.remove(a.id);
    }
    this.deps.db.delete(videoGroup).where(eq(videoGroup.id, id)).run();
    this.changed(row.projectId, id);
  }

  /** 프로젝트에 이미 있는 자료를 묶음에 넣는다. */
  take(id: number, assetIds: readonly number[]): void {
    const { projectId } = this.get(id);
    for (const assetId of assetIds) {
      if (this.deps.assets.get(assetId).projectId !== projectId) {
        throw new NotFoundError(`자료를 찾을 수 없습니다(#${assetId}).`);
      }
    }
    for (const assetId of assetIds) {
      this.deps.db.update(asset).set({ groupId: id }).where(eq(asset.id, assetId)).run();
    }
    this.deps.records.publish({ projectId, what: 'asset' });
  }

  assetsOf(id: number): AssetRow[] {
    return this.deps.db.select().from(asset).where(eq(asset.groupId, id)).orderBy(asc(asset.id)).all();
  }

  /**
   * 묶음을 고르지 않고 나눌 때(폰, 자료 화면에서 먼저 올린 자료): 아직 묶음에 넣지 않은 자료로 새 묶음을 만든다.
   * 그런 자료가 없으면 마지막 묶음이다. 둘 다 없으면 null.
   */
  fromLoose(projectId: number): VideoGroupRow | null {
    const loose = this.deps.assets.list(projectId).filter((a) => a.groupId === null);
    if (loose.length === 0) {
      return this.list(projectId).at(-1) ?? null;
    }
    const group = this.create(projectId, this.nameFor(loose));
    this.take(
      group.id,
      loose.map((a) => a.id),
    );
    return group;
  }

  /** 묶음이 없던 때(0.47.0 앞) 나눈 영상을 프로젝트마다 묶음 하나로 둔다. 한 번만 한다. */
  adoptOld(): void {
    const { db } = this.deps;
    if (db.select().from(setting).where(eq(setting.key, ADOPTED)).get() !== undefined) {
      return;
    }
    db.transaction((tx) => {
      for (const p of tx.select({ id: project.id, approve: project.approveTopics }).from(project).all()) {
        const loose = and(eq(episode.projectId, p.id), eq(episode.source, 'NOTES'), isNull(episode.groupId));
        const videos = tx.select({ status: episode.status }).from(episode).where(loose).all();
        if (videos.length === 0) {
          continue;
        }
        const assets = tx
          .select()
          .from(asset)
          .where(and(eq(asset.projectId, p.id), isNull(asset.groupId)))
          .orderBy(asc(asset.id))
          .all();
        const group = tx
          .insert(videoGroup)
          .values({ projectId: p.id, name: this.nameFor(assets), waiting: p.approve && videos.every((e) => e.status === 'PLANNED') })
          .returning()
          .get();
        tx.update(episode).set({ groupId: group.id }).where(loose).run();
        tx.update(asset)
          .set({ groupId: group.id })
          .where(and(eq(asset.projectId, p.id), isNull(asset.groupId)))
          .run();
      }
      tx.insert(setting).values({ key: ADOPTED, value: '1' }).run();
    });
  }

  private nameFor(assets: readonly AssetRow[]): string {
    const first = assets.find((a) => a.kind === 'BRIEF') ?? assets[0];
    return first === undefined ? '새 묶음' : groupNameFrom(first.file, first.kind === 'BRIEF' ? this.deps.assets.briefText(first) : null);
  }

  private changed(projectId: number, id: number): void {
    this.deps.records.publish({ projectId, what: 'episode', id });
  }
}

/** 주제 나누기 작업의 묶음. 묶음이 없던 때의 작업이면 null. */
export function groupOf(job: Job): number | null {
  return (job.input as Partial<TopicsJobInput> | null)?.groupId ?? null;
}

function cleanName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (clean === '') {
    throw new InputError('묶음 이름을 입력하세요.');
  }
  if ([...clean].length > GROUP_NAME_MAX) {
    throw new InputError(`묶음 이름은 ${GROUP_NAME_MAX}자까지입니다.`);
  }
  return clean;
}
