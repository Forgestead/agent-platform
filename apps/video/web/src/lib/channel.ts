import type { ChannelVideo, DirectVideo, DirectVideoState, EpisodeYouTube, Privacy, VideoNumbers, VideoStats } from '@api/lecture.ts';

import type { VideoRef } from './api.ts';

/** 채널 화면의 목록(순수 함수, `test/channel.test.ts`): 이 플랫폼에서 올린 영상과 유튜브에서 직접 올린 영상을 한 모양으로 다룬다. */

/** 직접 올린 영상의 묶음 이름. */
export const DIRECT_GROUP = '유튜브에서 직접 업로드';

export interface ChannelItem {
  readonly ref: VideoRef;
  readonly title: string;
  readonly videoSec: number | null;
  /** 이 플랫폼의 그림이면 `/` 로 시작하고, 유튜브의 썸네일이면 전체 주소다. */
  readonly image: string | null;
  readonly group: string;
  readonly playlistUrl: string | null;
  /** 만든 프로젝트. 직접 올린 영상이면 null. */
  readonly project: { readonly id: number; readonly label: string } | null;
  readonly youtube: EpisodeYouTube;
  readonly state: DirectVideoState | null;
  readonly stats: (VideoNumbers & { readonly found: boolean }) | undefined;
}

export function channelItems(
  own: readonly ChannelVideo[],
  stats: readonly VideoStats[],
  direct: readonly DirectVideo[],
): readonly ChannelItem[] {
  const statsOf = new Map(stats.map((s) => [s.episodeId, s]));
  const ownIds = new Set(own.map((v) => v.youtube.videoId));
  return [
    ...own.map((v): ChannelItem => {
      const s = statsOf.get(v.episodeId);
      return {
        ref: v.episodeId,
        // 유튜브에서 고친 제목이 있으면 그것이 지금 제목이다
        title: s?.title ?? v.title,
        videoSec: v.videoSec,
        // 같은 편을 다시 만들면 주소가 같아 옛 그림이 보이지 않게 길이를 붙인다
        image: v.posterUrl === null ? null : `${v.posterUrl}?v=${v.videoSec ?? 0}`,
        group: v.course,
        playlistUrl: v.playlistUrl,
        project: { id: v.projectId, label: v.number === null ? v.projectName : `${v.projectName} ${v.number}편` },
        youtube: v.youtube,
        state: null,
        stats: s,
      };
    }),
    ...direct
      // 두 목록을 따로 읽는 사이에 이 플랫폼에서 올린 영상
      .filter((v) => !ownIds.has(v.youtube.videoId))
      .map((v): ChannelItem => ({
        ref: v.youtube.videoId,
        title: v.title,
        videoSec: v.videoSec,
        image: v.thumbnailUrl,
        group: DIRECT_GROUP,
        playlistUrl: null,
        project: null,
        youtube: v.youtube,
        state: v.state,
        stats: { ...v.stats, found: true },
      })),
  ];
}

export const CHANNEL_SORTS = ['group', 'new', 'views', 'watch'] as const;
export type ChannelSort = (typeof CHANNEL_SORTS)[number];
export const SORT_LABELS: Readonly<Record<ChannelSort, string>> = {
  group: '재생목록별',
  new: '최신순',
  views: '조회수순',
  watch: '시청 시간순',
};

/** 고르는 공개 범위(null 이면 전체). */
export type ChannelFilter = Privacy | null;

/** 공개 범위와 제목으로 거른다(대소문자를 가리지 않는다). */
export function filterItems(items: readonly ChannelItem[], filter: ChannelFilter, query: string): readonly ChannelItem[] {
  // macOS 에서 만든 제목은 자모가 풀려 있을 수 있다
  const plain = (text: string) => text.normalize('NFC').toLowerCase();
  const q = plain(query.trim());
  return items.filter((v) => (filter === null || v.youtube.privacy === filter) && plain(v.title).includes(q));
}

export interface ChannelGroup {
  /** 묶지 않고 순서대로 보일 때는 null. */
  readonly name: string | null;
  readonly playlistUrl: string | null;
  readonly videos: readonly ChannelItem[];
}

/** 재생목록별이면 과목마다 묶고(새로 업로드한 영상이 있는 과목부터, 직접 올린 것은 끝에), 아니면 한 줄로 세운다. */
export function arrange(items: readonly ChannelItem[], sort: ChannelSort): readonly ChannelGroup[] {
  if (items.length === 0) {
    return [];
  }
  if (sort !== 'group') {
    const by: Readonly<Record<Exclude<ChannelSort, 'group'>, (v: ChannelItem) => number>> = {
      new: (v) => v.youtube.uploadedAt,
      views: (v) => v.stats?.views ?? -1,
      watch: (v) => v.stats?.watchMinutes ?? -1,
    };
    return [{ name: null, playlistUrl: null, videos: [...items].sort((a, b) => by[sort](b) - by[sort](a)) }];
  }
  // 과목 이름이 직접 올린 묶음의 이름과 같아도 섞지 않는다
  const groups = new Map<string, ChannelItem[]>();
  for (const v of items) {
    const key = `${v.project === null ? 1 : 0}${v.group}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  return [...groups.values()].map((videos) => ({ name: videos[0]!.group, playlistUrl: videos[0]!.playlistUrl, videos }));
}

/** 채널 전체의 합. 시청 시간은 집계된 영상만 더하고, 하나도 없으면 null. */
export function channelTotals(stats: readonly VideoNumbers[]): { views: number; likes: number; watchMinutes: number | null } {
  const watched = stats.filter((s) => s.watchMinutes !== null);
  return {
    views: stats.reduce((n, s) => n + s.views, 0),
    likes: stats.reduce((n, s) => n + s.likes, 0),
    watchMinutes: watched.length === 0 ? null : watched.reduce((n, s) => n + s.watchMinutes!, 0),
  };
}

export const STATE_LABELS: Readonly<Record<DirectVideoState, string>> = {
  live: '라이브 중',
  upcoming: '라이브 예정',
  processing: '유튜브가 처리 중',
  failed: '처리 실패',
  rejected: '유튜브가 거부함',
};
