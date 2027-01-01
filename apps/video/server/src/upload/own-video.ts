import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { OWN_VIDEO_CHUNK_BYTES, OWN_VIDEO_EXTENSIONS, OWN_VIDEO_MAX_BYTES } from '../api/limits.ts';
import type { AppConfig } from '../config/config.ts';
import { NotFoundError } from '../errors.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { episodeDir, OWN_POSTER } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import { probeVideo, writePoster } from '../render/probe.ts';
import { FFMPEG_MISSING, findFfmpeg } from '../render/tools-locate.ts';
import { TransitionError } from '../stage/machine.ts';
import { checkSize, EMPTY_FILE, extensionOf } from './check.ts';

export interface OwnVideoDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
}

export interface OwnVideoStart {
  /** 파일을 넣을 영상. null 이면 승인한 대본으로 만드는 영상(프로젝트에 하나)이고, `new` 면 재생목록에 새 영상을 더한다. */
  readonly episodeId: number | null | 'new';
  readonly name: string;
  readonly size: number;
}

interface Session {
  readonly projectId: number;
  readonly episodeId: OwnVideoStart['episodeId'];
  readonly name: string;
  readonly ext: string;
  readonly size: number;
  readonly path: string;
  received: number;
  /** 조각을 쓰거나 마무리하는 중. 같은 올리기의 요청 둘이 섞이지 않게 한다. */
  busy: boolean;
}

/** 올리는 동안의 파일이 놓이는 폴더(프로젝트 폴더 기준). */
const PARTS = join('outputs', 'uploads');

/**
 * 사람이 만든 완성 파일 넣기. 영상은 몇 GB 가 될 수 있어 조각으로 나눠 받아 디스크에 바로 쓴다(요청 본문 상한을 올리지 않는다).
 * 올리던 자리는 메모리에만 있다: 재시작하면 처음부터 다시 올린다. 남은 조각 파일은 그 프로젝트의 다음 올리기가 지운다.
 */
export class OwnVideoUploads {
  private readonly sessions = new Map<string, Session>();

  constructor(private readonly deps: OwnVideoDeps) {}

  start(projectId: number, input: OwnVideoStart): { readonly uploadId: string; readonly chunkBytes: number } {
    const dir = join(this.deps.projects.dirOf(projectId), PARTS);
    const ext = extensionOf(input.name);
    if (!(OWN_VIDEO_EXTENSIONS as readonly string[]).includes(ext)) {
      throw new InputError('영상 파일은 MP4, MOV, WEBM만 받습니다.');
    }
    if (input.size === 0) {
      throw new InputError(EMPTY_FILE);
    }
    checkSize(input.size, OWN_VIDEO_MAX_BYTES);
    if (findFfmpeg(this.deps.config.ffmpeg) === null) {
      throw new TransitionError(FFMPEG_MISSING);
    }
    this.target(projectId, input.episodeId);
    for (const [id, s] of this.sessions) {
      if (s.projectId === projectId) {
        if (s.busy) {
          throw new TransitionError('다른 영상 파일을 업로드하는 중입니다. 끝난 뒤 다시 시도하세요.');
        }
        this.sessions.delete(id);
      }
    }
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const uploadId = randomUUID();
    const path = join(dir, `${uploadId}.part`);
    this.sessions.set(uploadId, {
      projectId,
      episodeId: input.episodeId,
      name: input.name,
      ext,
      size: input.size,
      path,
      received: 0,
      busy: false,
    });
    return { uploadId, chunkBytes: OWN_VIDEO_CHUNK_BYTES };
  }

  /** 조각 하나를 `offset` 자리에 쓴다. 이미 받은 자리부터 다시 보낸 조각은 덮어쓴다. 받은 바이트를 돌려준다. */
  async append(uploadId: string, offset: number, bytes: Uint8Array): Promise<number> {
    return this.exclusive(uploadId, async (s) => {
      if (offset > s.received) {
        throw new TransitionError(`앞 조각이 빠졌습니다. ${s.received}바이트부터 다시 보내세요.`);
      }
      if (offset + bytes.length > s.size) {
        throw new InputError('알린 크기보다 큰 파일입니다. 처음부터 다시 업로드하세요.');
      }
      const file = await open(s.path, existsSync(s.path) ? 'r+' : 'w');
      try {
        let at = 0;
        while (at < bytes.length) {
          at += (await file.write(bytes, at, bytes.length - at, offset + at)).bytesWritten;
        }
      } finally {
        await file.close();
      }
      s.received = Math.max(s.received, offset + bytes.length);
      return s.received;
    });
  }

  /** 다 받았다: 영상인지 확인하고 편 폴더로 옮겨 편에 붙인다. 편 id 를 돌려준다. */
  async finish(uploadId: string): Promise<number> {
    return this.exclusive(uploadId, async (s) => {
      if (s.received !== s.size || statSync(s.path).size !== s.size) {
        throw new TransitionError('파일을 끝까지 받지 못했습니다. 다시 업로드하세요.');
      }
      const ffmpeg = findFfmpeg(this.deps.config.ffmpeg);
      if (ffmpeg === null) {
        throw new TransitionError(FFMPEG_MISSING);
      }
      const seconds = await probeVideo(ffmpeg, s.path);
      if (seconds === null) {
        this.drop(uploadId, s);
        throw new InputError('영상을 읽을 수 없는 파일입니다. 다시 내보낸 MP4 파일로 시도하세요.');
      }
      const row =
        s.episodeId === 'new'
          ? this.deps.episodes.addOwn(s.projectId, s.name)
          : (this.target(s.projectId, s.episodeId) ?? this.deps.episodes.ensureScriptEpisode(s.projectId));
      const dir = join(this.deps.projects.dirOf(s.projectId), episodeDir(row.number));
      mkdirSync(dir, { recursive: true });
      const poster = join(dir, OWN_POSTER);
      rmSync(poster, { force: true });
      await writePoster(ffmpeg, s.path, Math.min(1, seconds / 2), poster);
      // 그림을 뽑는 사이 작업이 시작됐을 수 있다
      this.deps.episodes.assertOwnVideo(row.id);
      for (const ext of OWN_VIDEO_EXTENSIONS) {
        rmSync(join(dir, `own${ext}`), { force: true });
      }
      renameSync(s.path, join(dir, `own${s.ext}`));
      this.sessions.delete(uploadId);
      this.deps.episodes.ownVideoSet(row.id, `own${s.ext}`, seconds);
      return row.id;
    });
  }

  cancel(uploadId: string): void {
    const s = this.sessions.get(uploadId);
    if (s !== undefined && !s.busy) {
      this.drop(uploadId, s);
    }
  }

  /** 넣을 편. 대본으로 만드는 영상이 아직 없으면 null(마무리할 때 만든다). 넣을 수 없으면 던진다. */
  private target(projectId: number, episodeId: OwnVideoStart['episodeId']) {
    if (episodeId === 'new') {
      return null;
    }
    if (episodeId !== null) {
      const row = this.deps.episodes.assertOwnVideo(episodeId);
      if (row.projectId !== projectId) {
        throw new NotFoundError(`영상을 찾을 수 없습니다(#${episodeId}).`);
      }
      return row;
    }
    this.deps.episodes.assertScript(projectId);
    const row = this.deps.episodes.scriptEpisode(projectId);
    return row === null ? null : this.deps.episodes.assertOwnVideo(row.id);
  }

  private drop(uploadId: string, s: Session): void {
    this.sessions.delete(uploadId);
    rmSync(s.path, { force: true });
  }

  private async exclusive<T>(uploadId: string, run: (s: Session) => Promise<T>): Promise<T> {
    const s = this.sessions.get(uploadId);
    if (s === undefined) {
      throw new NotFoundError('업로드가 끊겼습니다. 처음부터 다시 업로드하세요.');
    }
    if (s.busy) {
      throw new TransitionError('앞 조각을 저장하는 중입니다. 잠시 뒤 다시 시도하세요.');
    }
    s.busy = true;
    try {
      return await run(s);
    } finally {
      s.busy = false;
    }
  }
}
