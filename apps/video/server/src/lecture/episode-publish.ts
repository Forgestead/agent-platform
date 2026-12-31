import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { EPISODE_BUSY } from '../api/lecture.ts';
import type { KitPart, PublishKit } from '../api/publish-kit.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { TransitionError } from '../stage/machine.ts';
import { jobTitle } from './episode-checks.ts';
import { type EpisodeShortDeps, EpisodeShorts } from './episode-shorts.ts';
import { canShort, episodeName, shortTitle } from './episode-view.ts';

export interface EpisodePublishDeps extends EpisodeShortDeps {
  /** 유튜브를 연결했는가(영상이 나온 뒤의 공개 준비와 자동 업로드). 없으면 자동으로 하지 않는다. */
  readonly youtubeReady?: () => boolean;
}

/** 공개 준비와 업로드 작업의 입력. */
export interface PublishJobInput {
  readonly episodeId: number;
  /** 앞 작업에 이어 자동으로 넣었다. 통합 화면의 배분이 막는 동안에는 줄에서 기다린다(`jobs/pace.ts`). */
  readonly auto?: true;
  /** 공개 준비에서 다시 만들 부분. 없으면 모두. */
  readonly part?: KitPart;
  /** 본편은 이미 올렸고 쇼츠만 올린다. */
  readonly shortOnly?: true;
}

/** 영상이 나온 뒤의 진행: 공개 준비(썸네일, 제목, 설명 후보) -> 쇼츠(설정) -> 사람의 확인(설정) -> 업로드. */
export abstract class EpisodePublish extends EpisodeShorts {
  constructor(protected override readonly deps: EpisodePublishDeps) {
    super(deps);
  }

  /** 영상이 나왔다: 유튜브를 연결했고 아직 올리지 않았으면 공개 준비를 만든다. */
  afterVideo(id: number): void {
    const row = this.get(id);
    if ((this.deps.youtubeReady?.() ?? false) && row.youtubeId === null && row.kit === null) {
      this.prepare(id, { auto: true });
    }
  }

  /** 공개 준비(썸네일, 제목, 설명, 태그 후보) 작업을 넣는다. 일부만 다시 만들 때는 나머지를 그대로 둔다. */
  prepare(id: number, { part = 'all', auto = false }: { readonly part?: KitPart; readonly auto?: boolean } = {}): Job {
    const row = this.get(id);
    if (row.videoSec === null) {
      throw new TransitionError(`${episodeName(row)}은 아직 영상이 없습니다.`);
    }
    if (part === 'thumbnails' && row.ownFile !== null) {
      throw new TransitionError('완성 파일을 넣은 영상은 썸네일을 직접 업로드하세요.');
    }
    this.assertNotBusy(row);
    const job = this.deps.submit('PUBLISH', String(row.projectId), jobTitle(row, '공개 준비'), {
      episodeId: id,
      ...(row.kit === null || part === 'all' ? {} : { part }),
      ...(auto ? { auto } : {}),
    } satisfies PublishJobInput);
    this.update(row, { status: 'PREPARING', jobId: job.id, error: null });
    return job;
  }

  /** 공개 준비가 나왔다. 쇼츠를 아직 만들지 않았으면 이어서 만든다(설정). */
  prepared(id: number, kit: PublishKit): void {
    const row = this.get(id);
    this.update(row, { status: 'RENDERED', kit, error: null });
    if (row.short === null && canShort(row) && this.deps.projects.get(row.projectId).makeShorts) {
      this.makeShort(id, { auto: true });
    }
    this.autoUpload(id);
  }

  /** 사람이 확인하지 않기로 했으면 첫 후보로 업로드한다. 쇼츠를 만드는 중이면 끝난 뒤에 하고, 이미 올린 편은 다시 올리지 않는다. */
  protected autoUpload(id: number): void {
    const row = this.get(id);
    const { autoUpload, approvePublish } = this.deps.projects.get(row.projectId);
    const ready = row.status === 'RENDERED' && row.kit !== null && row.youtubeId === null && row.short?.state !== 'MAKING';
    // 검증이 찾은 문제가 남은 쇼츠는 사람이 보고 정한다
    const checked = (row.short?.video?.issues ?? []).length === 0;
    if (autoUpload && !approvePublish && ready && checked && (this.deps.youtubeReady?.() ?? false)) {
      this.upload(id, { auto: true });
    }
  }

  /** 사람이 공개 준비를 고친다. 만드는 중이거나 업로드하는 중이면 409. */
  editKit(id: number, change: (kit: PublishKit, row: EpisodeRow) => PublishKit): void {
    const row = this.kitRow(id);
    this.update(row, { kit: change(row.kit, row) });
  }

  /** 지금 고칠 수 있는 공개 준비. */
  kitRow(id: number): EpisodeRow & { kit: PublishKit } {
    const row = this.get(id);
    this.assertNotBusy(row);
    if (row.kit === null) {
      throw new TransitionError('공개 준비를 먼저 만드세요.');
    }
    return row as EpisodeRow & { kit: PublishKit };
  }

  /** 유튜브 올리기 작업을 넣는다(다시 올리기도 같다: 새 영상이 생긴다). */
  upload(id: number, { auto = false }: { readonly auto?: boolean } = {}): Job {
    const row = this.get(id);
    if (row.videoSec === null) {
      throw new TransitionError(row.source === 'SCRIPT' ? '업로드할 영상이 아직 없습니다.' : `${row.number}편은 아직 영상이 없습니다.`);
    }
    if (EPISODE_BUSY.has(row.status)) {
      throw new TransitionError(`${episodeName(row)} 작업이 아직 실행 중입니다.`);
    }
    // 업로드는 다른 작업과 나란히 돈다. 주제를 다시 나누면 편의 행이 바뀌어, 올라간 영상의 기록을 잃는다
    this.assertNotSplitting(row.projectId);
    const job = this.deps.submit('UPLOAD', String(row.projectId), jobTitle(row, '유튜브 업로드'), {
      episodeId: id,
      ...(auto ? { auto } : {}),
    } satisfies PublishJobInput);
    this.update(row, { status: 'UPLOADING', jobId: job.id, error: null });
    return job;
  }

  /** 본편을 올린 뒤에 만든 쇼츠를 올린다. */
  uploadShort(id: number): Job {
    const row = this.uploadedRow(id);
    if (row.status !== 'UPLOADED') {
      throw new TransitionError(`${episodeName(row)} 작업이 아직 실행 중입니다.`);
    }
    if (shortTitle(row.short) === null) {
      throw new TransitionError('업로드할 쇼츠가 없습니다.');
    }
    this.assertNotSplitting(row.projectId);
    const input: PublishJobInput = { episodeId: id, shortOnly: true };
    const job = this.deps.submit('UPLOAD', String(row.projectId), jobTitle(row, '쇼츠 업로드'), input);
    this.update(row, { status: 'UPLOADING', jobId: job.id, error: null });
    return job;
  }
}
