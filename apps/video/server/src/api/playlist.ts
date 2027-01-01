import type { EpisodeView, LectureSettings } from './lecture.ts';

/** 프로젝트 하나가 유튜브 재생목록 하나다. 그 안의 영상은 자료를 한 번 넣을 때마다 생기는 묶음으로 나뉜다. */

/** 묶음에 넣은 자료 하나. */
export interface GroupAsset {
  readonly id: number;
  readonly file: string;
}

/** 묶음: 자료를 한 번 넣은 것과 거기서 나눈 영상들(영상은 `EpisodeView.groupId` 로 잇는다). */
export interface GroupView {
  readonly id: number;
  readonly name: string;
  readonly assets: readonly GroupAsset[];
  /** 나눈 영상 가운데 만들 것을 사람이 고르기를 기다린다. */
  readonly waiting: boolean;
  /** 자료를 영상으로 나누는 작업이 줄에 있거나 돈다. */
  readonly splitting: boolean;
  /** 마지막 나누기가 실패한 이유. */
  readonly error: string | null;
}

/** AI 가 추천한 재생목록 이름. */
export interface NameIdea {
  readonly name: string;
  readonly why: string;
}

export interface PlaylistView {
  /** 유튜브 재생목록의 이름. 따로 정하지 않았으면 프로젝트 이름. */
  readonly name: string;
  /** 유튜브에 만든 재생목록의 주소. 아직 올린 영상이 없으면 null. */
  readonly url: string | null;
  readonly ideas: readonly NameIdea[];
  /** 이름을 추천받는 작업이 줄에 있거나 돈다. */
  readonly suggesting: boolean;
}

/** 재생목록 화면 하나에 필요한 것(`GET /api/projects/:id/lecture`). */
export interface LectureView {
  readonly settings: LectureSettings;
  /** 재생목록의 차례대로. */
  readonly episodes: readonly EpisodeView[];
  readonly groups: readonly GroupView[];
  readonly playlist: PlaylistView;
}

export const GROUP_NAME_MAX = 80;
/** 직접 적는 주제의 한계(글자). */
export const TOPIC_TEXT_MAX = 500;
/** 목표 길이를 정하지 않은 프로젝트에서 직접 적은 주제의 목표 길이(초). */
export const TOPIC_TARGET_SEC = 300;

export const playlistName = (p: { readonly name: string; readonly course: string | null }): string => p.course ?? p.name;

/** 「1주차」, 「3강」, 「02.」처럼 차례만 알리는 앞머리. */
const ORDER_HEAD = /^(?:제?\s*\d+\s*(?:주차|주|강|장|차시|회차|회)(?=[\s.:)\-–—_·,]|$)|\d+(?=\s*[.)\-–—_:]|\s))[\s.:)\-–—_·,]*/;

/** 묶음의 첫 이름: 노트의 첫 제목, 없으면 파일 이름. 시청자에게 보이지 않지만 차례 번호는 뺀다. */
export function groupNameFrom(file: string, text: string | null): string {
  const heading = text === null ? undefined : /^#\s+(.+?)\s*#*\s*$/m.exec(text)?.[1]?.replace(/[*_`]/g, '');
  const base = file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
  for (const from of [heading, base]) {
    let name = (from ?? '').trim();
    for (let next = name.replace(ORDER_HEAD, ''); next !== name; next = name.replace(ORDER_HEAD, '')) {
      name = next;
    }
    if (name !== '') {
      return [...name].slice(0, GROUP_NAME_MAX).join('');
    }
  }
  return base.trim() === '' ? '새 묶음' : base.trim();
}
