import type { ChannelVideo, DirectVideo, EpisodeYouTube, Privacy, VideoStats } from '@api/lecture.ts';
import { describe, expect, test } from 'bun:test';

import { arrange, channelItems, channelTotals, DIRECT_GROUP, filterItems } from '../src/lib/channel.ts';

const yt = (videoId: string, privacy: Privacy, uploadedAt: number): EpisodeYouTube => ({
  videoId,
  url: `https://youtu.be/${videoId}`,
  privacy,
  uploadedAt,
  publishAt: null,
  schedulable: false,
  thumbnailError: null,
  shortUrl: null,
  shortError: null,
});
const NUMBERS = { views: 10, likes: 1, watchMinutes: null, avgViewSec: null, avgViewPct: null };
const own = (episodeId: number, course: string, privacy: Privacy): ChannelVideo => ({
  episodeId,
  projectId: 1,
  projectName: 'P',
  number: episodeId,
  title: `편 ${episodeId}`,
  videoSec: 60,
  posterUrl: '/p.png',
  course,
  playlistUrl: null,
  youtube: yt(`v${episodeId}`, privacy, episodeId),
});
const direct = (id: string, title: string, privacy: Privacy, at: number, views: number): DirectVideo => ({
  title,
  videoSec: 30,
  thumbnailUrl: 'https://i.ytimg.com/x.jpg',
  state: null,
  youtube: yt(id, privacy, at),
  stats: { ...NUMBERS, views },
});
const stats: VideoStats[] = [{ ...NUMBERS, episodeId: 3, videoId: 'v3', views: 50, title: '고친 제목', found: true }];
const items = channelItems([own(3, '나', 'private'), own(2, '가', 'public'), own(1, '나', 'public')], stats, [
  direct('trip', 'Jeju 여행', 'public', 10, 100),
  // 두 목록을 읽는 사이에 이 플랫폼에서 올린 영상은 한 번만 보인다
  direct('v2', '겹침', 'public', 2, 1),
]);
const shape = (groups: ReturnType<typeof arrange>) => groups.map((g) => [g.name, g.videos.map((v) => v.ref)]);

describe('채널 목록', () => {
  test('재생목록별로 묶고, 직접 올린 영상은 끝에 따로 묶는다', () => {
    expect(shape(arrange(items, 'group'))).toEqual([
      ['나', [3, 1]],
      ['가', [2]],
      [DIRECT_GROUP, ['trip']],
    ]);
    expect(shape(arrange(filterItems(items, 'public', ''), 'group'))).toEqual([
      ['가', [2]],
      ['나', [1]],
      [DIRECT_GROUP, ['trip']],
    ]);
    const same = channelItems([own(1, DIRECT_GROUP, 'public')], [], [direct('trip', 'T', 'public', 1, 1)]);
    expect(arrange(same, 'group')).toHaveLength(2);
    expect(arrange([], 'new')).toEqual([]);
  });

  test('최신순과 조회수순은 두 가지 영상을 섞어 세운다', () => {
    expect(shape(arrange(items, 'new'))).toEqual([[null, ['trip', 3, 2, 1]]]);
    expect(shape(arrange(items, 'views'))).toEqual([[null, ['trip', 3, 2, 1]]]);
  });

  test('유튜브의 지금 제목으로 찾는다(대소문자, 풀린 자모)', () => {
    expect(filterItems(items, null, ' jeju ').map((v) => v.ref)).toEqual(['trip']);
    expect(filterItems(items, null, '고친'.normalize('NFD')).map((v) => v.ref)).toEqual([3]);
    expect(filterItems(items, 'private', 'jeju')).toEqual([]);
  });

  test('합계의 시청 시간은 집계된 것만 더하고, 하나도 없으면 null', () => {
    expect(channelTotals([NUMBERS])).toEqual({ views: 10, likes: 1, watchMinutes: null });
    expect(channelTotals([NUMBERS, { ...NUMBERS, watchMinutes: 5 }])).toEqual({ views: 20, likes: 2, watchMinutes: 5 });
  });
});
