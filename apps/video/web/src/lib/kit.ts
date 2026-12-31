import { EPISODE_STATUS_LABELS, type EpisodeView } from '@api/lecture.ts';
import type { PublishKitView } from '@api/publish-kit.ts';

import { isBusy, statusLabel } from './lecture.ts';

/** 「공개 준비」 화면의 판단(순수 함수, `test/kit.test.ts`). */

/**
 * - `making`: 후보를 만드는 중
 * - `ready`: 사람이 고를 차례
 * - `none`: 영상은 있는데 후보가 없다(만들지 않았거나 실패)
 * - `busy`: 다른 작업이 돈다(영상 생성, 업로드)
 * - `done`: 업로드했다
 * - `early`: 영상이 아직 없다
 */
export type KitState = 'making' | 'ready' | 'none' | 'busy' | 'done' | 'early';

export function kitState(ep: EpisodeView): KitState {
  if (ep.status === 'PREPARING') {
    return 'making';
  }
  if (isBusy(ep)) {
    return 'busy';
  }
  if (ep.status === 'UPLOADED') {
    return 'done';
  }
  if (ep.videoSec === null) {
    return 'early';
  }
  return ep.kit === null ? 'none' : 'ready';
}

/** 편 고르기에 붙는 배지. */
export function kitBadge(ep: EpisodeView): readonly [className: string, text: string] {
  switch (kitState(ep)) {
    case 'making':
      return ['run', '후보 만드는 중'];
    case 'ready':
      return ['wait', '확인할 일'];
    case 'none':
      return ep.error === null ? ['gray', '후보 없음'] : ['err', '실패'];
    case 'busy':
      return ['run', statusLabel(ep)];
    case 'done':
      return ['ok', EPISODE_STATUS_LABELS.UPLOADED];
    case 'early':
      return ['gray', '영상 없음'];
  }
}

/** 처음 보일 편: 고를 차례인 편, 없으면 만드는 중이거나 후보가 없는 편, 그다음은 첫 편. */
export function firstEpisode(list: readonly EpisodeView[]): EpisodeView | null {
  for (const state of ['ready', 'making', 'none'] as const) {
    const found = list.find((e) => kitState(e) === state);
    if (found !== undefined) {
      return found;
    }
  }
  return list[0] ?? null;
}

/** 지금 고른 썸네일의 주소. 고른 후보, 직접 업로드한 그림, 영상의 첫 그림의 차례다. */
export function chosenThumbnail(ep: EpisodeView, kit: PublishKitView): string | null {
  return (kit.thumbnail === null ? undefined : kit.thumbnails[kit.thumbnail]?.url) ?? kit.ownImageUrl ?? ep.posterUrl;
}

/** 입력한 태그: 쉼표나 줄바꿈으로 나눈다. */
export function tagsOf(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((t) => t.trim().replace(/^#/, ''))
        .filter((t) => t !== ''),
    ),
  ];
}
