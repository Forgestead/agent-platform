import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { YT_TITLE_MAX } from '../api/lecture.ts';
import {
  KIT_DESCRIPTION_MAX,
  type PublishKit,
  type PublishKitPatch,
  tagsProblem,
  type ThumbnailDesign,
  thumbTextProblem,
  type TitleChoice,
} from '../api/publish-kit.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import type { AppConfig } from '../config/config.ts';
import type { EpisodeRow } from '../db/schema.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import { episodeDir, ownThumbnail, THUMBS } from '../lecture/episode-view.ts';
import type { ProjectService } from '../project/project-service.ts';
import type { RenderThumbnails } from '../render/thumbnail.ts';
import { BROWSER_MISSING, findBrowser } from '../render/tools-locate.ts';
import { TransitionError } from '../stage/machine.ts';

/** 사람이 공개 준비를 고치는 일: 후보 고르기, 글 고치기, 썸네일 다시 그리기와 직접 넣기. */

export interface KitActionDeps {
  readonly config: AppConfig;
  readonly projects: ProjectService;
  readonly episodes: EpisodeService;
  readonly renderThumbnails: RenderThumbnails;
}

/** 썸네일을 그려 파일 이름을 차례대로 돌려준다. */
export async function drawThumbnails(
  deps: Pick<KitActionDeps, 'config' | 'projects' | 'renderThumbnails'>,
  row: EpisodeRow,
  visual: EpisodeVisual,
  designs: readonly ThumbnailDesign[],
): Promise<string[]> {
  const browserPath = findBrowser(deps.config.browser);
  if (browserPath === null) {
    throw new Error(BROWSER_MISSING);
  }
  const outDir = join(folderOf(deps, row), THUMBS);
  return deps.renderThumbnails({ visual, look: deps.projects.get(row.projectId).look, designs, outDir, browserPath });
}

export function patchKit(deps: KitActionDeps, id: number, patch: PublishKitPatch): void {
  deps.episodes.editKit(id, (kit, row) => {
    const { thumbnail, title } = patch;
    if (
      thumbnail === null ? ownThumbnail(folderOf(deps, row)) === null : thumbnail !== undefined && kit.thumbnails[thumbnail] === undefined
    ) {
      throw new InputError('선택한 썸네일이 없습니다. 화면을 새로고침하세요.');
    }
    if (title !== undefined && kit.titles[title] === undefined) {
      throw new InputError('선택한 제목이 없습니다. 화면을 새로고침하세요.');
    }
    return {
      ...kit,
      ...(thumbnail === undefined ? {} : { thumbnail }),
      ...(title === undefined ? {} : { title }),
      ...(patch.titles === undefined ? {} : { titles: retitled(kit.titles, patch.titles) }),
      ...(patch.description === undefined ? {} : { description: checkedDescription(patch.description) }),
      ...(patch.tags === undefined ? {} : { tags: checkedTags(patch.tags) }),
    };
  });
}

export function retitled(old: readonly TitleChoice[], titles: readonly string[]): readonly TitleChoice[] {
  if (titles.length !== old.length) {
    throw new InputError('제목 후보가 바뀌었습니다. 화면을 새로고침하세요.');
  }
  return old.map((t, i) => {
    const title = titles[i]!.replace(/\s+/g, ' ').trim();
    if (title === '' || [...title].length > YT_TITLE_MAX) {
      throw new InputError(`제목은 1~${YT_TITLE_MAX}자로 입력하세요.`);
    }
    return { ...t, title };
  });
}

function checkedDescription(text: string): string {
  if ([...text].length > KIT_DESCRIPTION_MAX) {
    throw new InputError(`설명은 ${KIT_DESCRIPTION_MAX}자까지입니다.`);
  }
  return text.trim();
}

function checkedTags(tags: readonly string[]): string[] {
  const clean = [...new Set(tags.map((t) => t.trim().replace(/^#/, '')).filter((t) => t !== ''))];
  const problem = tagsProblem(clean);
  if (problem !== null) {
    throw new InputError(problem);
  }
  return clean;
}

/** 썸네일 하나의 문구나 바탕 장면을 바꿔 다시 그리고, 그것을 고른다. */
export async function redrawThumbnail(deps: KitActionDeps, id: number, index: number, design: ThumbnailDesign): Promise<void> {
  const row = deps.episodes.kitRow(id);
  const old = row.kit.thumbnails[index];
  if (old === undefined || row.visual === null) {
    throw new InputError('선택한 썸네일이 없습니다. 화면을 새로고침하세요.');
  }
  const problem = thumbTextProblem(design.text);
  if (problem !== null) {
    throw new InputError(problem);
  }
  if (row.visual.scenes.find((s) => s.id === design.sceneId)?.beats[design.beat - 1] === undefined) {
    throw new InputError('선택한 장면이 없습니다. 화면을 새로고침하세요.');
  }
  const [file] = await drawThumbnails(deps, row, row.visual, [design]);
  deps.episodes.editKit(id, (kit) => {
    // 그리는 동안 후보가 바뀌었으면 엉뚱한 것을 덮는다
    if (kit.thumbnails[index]?.file !== old.file) {
      throw new TransitionError('그사이 썸네일 후보가 바뀌었습니다. 다시 시도하세요.');
    }
    return {
      ...kit,
      thumbnail: index,
      thumbnails: kit.thumbnails.map((t, i) => (i === index ? { ...t, ...design, file: file! } : t)),
    };
  });
}

const EXT: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/png': 'png' };

/** 직접 넣은 썸네일을 편 폴더에 둔다(하나만). 형식과 크기는 부르는 쪽이 본다. */
export async function writeOwnThumbnail(dir: string, bytes: Uint8Array, type: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const ext of Object.values(EXT)) {
    await rm(join(dir, `thumbnail-custom.${ext}`), { force: true });
  }
  await writeFile(join(dir, `thumbnail-custom.${EXT[type]}`), bytes);
}

/** 썸네일을 직접 넣고 그것을 고른다. */
export async function setKitImage(deps: KitActionDeps, id: number, bytes: Uint8Array, type: string): Promise<void> {
  const row = deps.episodes.kitRow(id);
  await writeOwnThumbnail(folderOf(deps, row), bytes, type);
  deps.episodes.editKit(id, (kit) => ({ ...kit, thumbnail: null }));
}

function folderOf(deps: Pick<KitActionDeps, 'projects'>, row: EpisodeRow): string {
  return join(deps.projects.dirOf(row.projectId), episodeDir(row.number));
}
