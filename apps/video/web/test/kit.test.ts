import type { EpisodeView } from '@api/lecture.ts';
import type { PublishKitView } from '@api/publish-kit.ts';
import type { ShortView } from '@api/short.ts';
import { describe, expect, test } from 'bun:test';

import { chosenThumbnail, clock, firstEpisode, kitBadge, kitState, shortBadge, shortUsed, tagsOf } from '../src/lib/kit.ts';

const KIT: PublishKitView = {
  thumbnails: [
    { text: '하나', sceneId: 's', beat: 1, why: '이유', file: 'a.jpg', url: '/a.jpg' },
    { text: '둘', sceneId: 's', beat: 1, why: '이유', file: 'b.jpg', url: '/b.jpg' },
  ],
  titles: [{ title: '제목', why: '이유' }],
  description: '설명',
  tags: [],
  thumbnail: 1,
  title: 0,
  ownImageUrl: null,
};
const ep = (patch: Partial<EpisodeView>) =>
  ({ id: 1, source: 'NOTES', status: 'RENDERED', videoSec: 60, kit: null, error: null, posterUrl: '/poster.png', ...patch }) as EpisodeView;

describe('공개 준비 화면', () => {
  test('편의 상태와 배지', () => {
    expect(kitState(ep({ kit: KIT }))).toBe('ready');
    expect(kitState(ep({ kit: KIT, status: 'PREPARING' }))).toBe('making');
    expect(kitState(ep({ status: 'WRITTEN', videoSec: null }))).toBe('early');
    expect(kitState(ep({ kit: KIT, status: 'UPLOADED' }))).toBe('done');
    expect(kitState(ep({ kit: KIT, status: 'UPLOADING' }))).toBe('busy');
    expect(kitBadge(ep({}))).toEqual(['gray', '후보 없음']);
    expect(kitBadge(ep({ error: '실패' }))).toEqual(['err', '실패']);
  });

  test('사람이 고를 차례인 편부터 보인다', () => {
    const list = [ep({ id: 1, status: 'UPLOADED' }), ep({ id: 2, status: 'PREPARING' }), ep({ id: 3, kit: KIT })];
    expect(firstEpisode(list)?.id).toBe(3);
    expect(firstEpisode(list.slice(0, 2))?.id).toBe(2);
    expect(firstEpisode(list.slice(0, 1))?.id).toBe(1);
    expect(firstEpisode([])).toBeNull();
  });

  test('썸네일은 고른 후보, 직접 업로드한 그림, 영상의 첫 그림의 차례다', () => {
    expect(chosenThumbnail(ep({}), KIT)).toBe('/b.jpg');
    expect(chosenThumbnail(ep({}), { ...KIT, thumbnail: null, ownImageUrl: '/own.png' })).toBe('/own.png');
    expect(chosenThumbnail(ep({}), { ...KIT, thumbnail: null })).toBe('/poster.png');
  });

  test('태그는 쉼표와 줄바꿈으로 나누고 # 과 겹친 것을 뺀다', () => {
    expect(tagsOf('#RAM, SSD,\nRAM, ')).toEqual(['RAM', 'SSD']);
  });
});

describe('쇼츠 칸', () => {
  const short = (patch: Partial<ShortView>): ShortView => ({
    state: 'READY',
    error: null,
    use: true,
    video: { seconds: 41.6, titles: [], title: 0, beats: [], videoUrl: '/v', posterUrl: '/p' },
    ...patch,
  });

  test('배지와 함께 올라가는지', () => {
    expect(shortBadge(ep({ short: null }))).toBeNull();
    expect(shortBadge(ep({ short: short({}) }))).toEqual(['ok', '42초 완성']);
    expect(shortUsed(ep({ short: short({}) }))).toBe(true);
    expect(shortBadge(ep({ short: short({ use: false }) }))).toEqual(['gray', '업로드 안 함']);
    expect(shortUsed(ep({ short: short({ use: false }) }))).toBe(false);
    expect(shortUsed(ep({ short: short({ state: 'MAKING' }) }))).toBe(false);
    // 다시 만들다 실패해도 앞의 것은 올릴 수 있다
    expect(shortBadge(ep({ short: short({ state: 'FAILED' }) }))).toEqual(['err', '실패']);
    expect(shortUsed(ep({ short: short({ state: 'FAILED' }) }))).toBe(true);
    expect(shortUsed(ep({ short: short({ state: 'FAILED', video: null }) }))).toBe(false);
  });

  test('시각', () => {
    expect([clock(0.4), clock(9.9), clock(61)]).toEqual(['0:00', '0:09', '1:01']);
  });
});
