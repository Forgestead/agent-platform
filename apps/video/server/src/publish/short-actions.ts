import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { CHARS_PER_SECOND } from '../api/reading.ts';
import { SHORT_SAY_MAX, SHORT_SEC, type ShortPatch } from '../api/short.ts';
import type { EpisodeService } from '../lecture/episode-service.ts';
import type { ProjectService } from '../project/project-service.ts';
import { visualSeconds } from '../tools/lecture-tools.ts';
import { retitled } from './kit-actions.ts';

/** 사람이 쇼츠를 고치는 일: 함께 업로드할지, 제목, 대본. */

export function patchShort(episodes: EpisodeService, id: number, patch: ShortPatch): void {
  episodes.editShort(id, (short) => {
    const { video } = short;
    if (patch.title !== undefined && video?.titles[patch.title] === undefined) {
      throw new InputError('선택한 제목이 없습니다. 화면을 새로고침하세요.');
    }
    return {
      ...short,
      use: patch.use ?? short.use,
      video:
        video === null
          ? null
          : {
              ...video,
              title: patch.title ?? video.title,
              titles: patch.titles === undefined ? video.titles : retitled(video.titles, patch.titles),
            },
    };
  });
}

/** 말을 고쳐 다시 찍는다. */
export function rewordShort(
  deps: { readonly episodes: EpisodeService; readonly projects: ProjectService },
  id: number,
  lines: readonly string[],
) {
  const row = deps.episodes.get(id);
  const video = row.short?.video ?? null;
  if (video === null || lines.length !== video.beats.length) {
    throw new InputError('쇼츠의 대본이 바뀌었습니다. 화면을 새로고침하세요.');
  }
  const says = lines.map((l) => l.replace(/\s+/g, ' ').trim());
  if (says.some((s) => s === '' || [...s].length > SHORT_SAY_MAX)) {
    throw new InputError(`문장은 1~${SHORT_SAY_MAX}자로 입력하세요.`);
  }
  let i = 0;
  const visual = {
    ...video.visual,
    scenes: video.visual.scenes.map((s) => ({ ...s, beats: s.beats.map((b) => ({ ...b, say: says[i++]! })) })),
  };
  const seconds = Math.round(visualSeconds(visual, deps.projects.get(row.projectId).speechRate ?? CHARS_PER_SECOND));
  if (seconds > SHORT_SEC.max) {
    throw new InputError(`쇼츠는 ${SHORT_SEC.max}초까지입니다. 지금 대본은 약 ${seconds}초라 줄여야 합니다.`);
  }
  return deps.episodes.makeShort(id, { says });
}
