import type { Job } from '@forgestead/agent-core/jobs/schema.ts';

import { EPISODE_BUSY } from '../api/lecture.ts';
import type { Short, ShortVideo } from '../api/short.ts';
import type { EpisodeRow } from '../db/schema.ts';
import { TransitionError } from '../stage/machine.ts';
import { type EpisodeCheckDeps, EpisodeChecks, jobTitle } from './episode-checks.ts';
import { canShort, episodeName } from './episode-view.ts';

export interface EpisodeShortDeps extends EpisodeCheckDeps {
  /** 줄에 있거나 도는 작업을 멈춘다. */
  readonly abortJob: (id: number) => boolean;
}

export interface ShortJobInput {
  readonly episodeId: number;
  readonly auto?: true;
  /** 사람이 고친 말(박자 차례대로 모두). 있으면 Claude 를 부르지 않고 그 말로 다시 찍는다. */
  readonly says?: readonly string[];
}

/** 편의 쇼츠. 편의 상태와 따로 돌아, 쇼츠를 만드는 동안에도 썸네일과 제목을 고를 수 있다. */
export abstract class EpisodeShorts extends EpisodeChecks {
  constructor(protected override readonly deps: EpisodeShortDeps) {
    super(deps);
  }

  protected abstract assertNotSplitting(groupId: number | null): void;
  /** 사람이 확인하지 않기로 한 프로젝트면 업로드한다. */
  protected abstract autoUpload(id: number): void;

  makeShort(id: number, { auto = false, says }: { readonly auto?: boolean; readonly says?: readonly string[] } = {}): Job {
    const row = this.get(id);
    if (!canShort(row)) {
      throw new TransitionError(
        row.videoSec === null
          ? `${episodeName(row)}은 아직 영상이 없습니다.`
          : '쇼츠는 3D 장면이 있는 영상에서만 만듭니다. 완성 파일을 넣은 영상과 도식만 있는 영상은 만들 수 없습니다.',
      );
    }
    if (row.short?.state === 'MAKING') {
      throw new TransitionError('쇼츠를 이미 만드는 중입니다.');
    }
    if (EPISODE_BUSY.has(row.status) && row.status !== 'PREPARING') {
      throw new TransitionError(`${episodeName(row)} 작업이 아직 실행 중입니다.`);
    }
    this.assertNotSplitting(row.groupId);
    const job = this.deps.submit('SHORT', String(row.projectId), jobTitle(row, '쇼츠'), {
      episodeId: id,
      ...(auto ? { auto } : {}),
      ...(says === undefined ? {} : { says }),
    } satisfies ShortJobInput);
    this.update(row, { short: { use: true, video: null, ...row.short, state: 'MAKING', jobId: job.id, error: null } });
    return job;
  }

  /** 이 작업이 지금 쇼츠의 것인가. 그사이 본편이 바뀌었으면 옛 장면이라 버린다. */
  makingShort(id: number, jobId: number): boolean {
    return this.get(id).short?.jobId === jobId;
  }

  shortMade(id: number, jobId: number, video: ShortVideo): void {
    const row = this.get(id);
    if (row.short?.jobId === jobId) {
      this.update(row, { short: { ...row.short, state: 'READY', error: null, video } });
      this.autoUpload(id);
    }
  }

  /** 만들지 못했다. 앞에 만든 것은 남고, 자동 업로드는 본편만으로 이어 간다. */
  shortNotMade(job: Job): void {
    const id = (job.input as Partial<ShortJobInput> | null)?.episodeId;
    const row = this.shortsMaking().find((e) => e.id === id);
    if (job.kind === 'SHORT' && job.status !== 'DONE' && row?.short?.jobId === job.id) {
      const error = job.status === 'ABORTED' ? '멈췄습니다.' : (job.error ?? '실패했습니다.');
      this.update(row, { short: { ...row.short, state: 'FAILED', error } });
      this.autoUpload(row.id);
    }
  }

  /** 사람이 쇼츠를 고친다(쓸지, 제목). 업로드하는 중이면 409. */
  editShort(id: number, change: (short: Short) => Short): void {
    const row = this.get(id);
    if (row.status === 'UPLOADING') {
      throw new TransitionError(`${episodeName(row)} 작업이 아직 실행 중입니다.`);
    }
    if (row.short === null) {
      throw new TransitionError('쇼츠를 먼저 만드세요.');
    }
    this.update(row, { short: change(row.short) });
  }

  /** 본편이 바뀐 뒤 옛 쇼츠를 만들던 작업을 멈춘다(`row` 는 바뀌기 전). */
  protected stopShort(row: EpisodeRow): void {
    if (row.short?.state === 'MAKING' && row.short.jobId !== null) {
      this.deps.abortJob(row.short.jobId);
    }
  }
}
