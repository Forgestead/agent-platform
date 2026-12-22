import type { EpisodeView } from '@api/lecture.ts';
import { describe, expect, test } from 'bun:test';

import { episodeActions, lectureSummary, sourceLabel, statsLine, waitingTopicApproval } from '../src/lib/lecture.ts';

const VISUAL = { title: 'T', scenes: [] };

function ep(patch: Partial<EpisodeView>): EpisodeView {
  return {
    id: 1,
    projectId: 1,
    number: 1,
    title: '편',
    goal: '목표',
    covers: [],
    targetSec: 600,
    status: 'PLANNED',
    error: null,
    visual: null,
    narrationChars: 0,
    videoSec: null,
    videoUrl: null,
    youtube: null,
    createdAt: 0,
    ...patch,
  };
}

const YT = { videoId: 'v', url: 'https://youtu.be/v', uploadedAt: 0, thumbnailError: null };

describe('편 단추', () => {
  test('작업 중이면 단추가 없다', () => {
    for (const status of ['WRITING', 'RENDERING', 'UPLOADING'] as const) {
      expect(episodeActions(ep({ status, visual: VISUAL }), true)).toEqual([]);
    }
  });

  test('대본만 있으면 승인이 주 단추, 영상이 나오면 올리기(연결했을 때만)', () => {
    expect(episodeActions(ep({ status: 'WRITTEN', visual: VISUAL }), true)).toEqual(['approve', 'rewrite']);
    const rendered = ep({ status: 'RENDERED', visual: VISUAL, videoSec: 600 });
    expect(episodeActions(rendered, true)).toEqual(['upload', 'rerender', 'rewrite']);
    expect(episodeActions(rendered, false)).toEqual(['rerender', 'rewrite']);
  });

  test('올린 편은 공개 범위 단추가 먼저고, 다시 만든 뒤에만 다시 올리기가 보인다', () => {
    const up = ep({ status: 'UPLOADED', visual: VISUAL, videoSec: 600, youtube: { ...YT, privacy: 'private' } });
    expect(episodeActions(up, true)[0]).toBe('publish');
    expect(episodeActions(up, true)).not.toContain('reupload');
    expect(episodeActions({ ...up, youtube: { ...YT, privacy: 'public' } }, true)[0]).toBe('unpublish');
    expect(episodeActions({ ...up, status: 'RENDERED' }, true)).toContain('reupload');
  });

  test('주제만 있거나 실패한 편은 다시 쓰기', () => {
    expect(episodeActions(ep({}), true)).toEqual(['rewrite']);
    expect(episodeActions(ep({ status: 'FAILED' }), true)).toEqual(['rewrite']);
  });
});

describe('요약과 통계', () => {
  test('편 수, 영상, 올림, 공개를 센다', () => {
    const list = [ep({ videoSec: 300, youtube: { ...YT, privacy: 'public' } }), ep({ videoSec: 200.5 }), ep({ status: 'WRITING' })];
    expect(lectureSummary(list)).toEqual({
      episodes: 3,
      withVideo: 2,
      uploaded: 1,
      published: 1,
      busy: 1,
      failed: 0,
      videoSec: 500.5,
    });
  });

  test('주제 승인 단추는 승인을 켰고 쓰지 않은 편이 있고 도는 작업이 없을 때', () => {
    expect(waitingTopicApproval(true, [ep({})])).toBe(true);
    expect(waitingTopicApproval(false, [ep({})])).toBe(false);
    expect(waitingTopicApproval(true, [ep({}), ep({ status: 'WRITING' })])).toBe(false);
    expect(waitingTopicApproval(true, [])).toBe(false);
  });

  test('통계 줄: 분석 전이면 그렇게 적는다', () => {
    const base = { episodeId: 1, videoId: 'v', views: 1234, likes: 5 };
    expect(statsLine(undefined)).toBe('통계 없음');
    expect(statsLine({ ...base, watchMinutes: null, avgViewSec: null })).toBe(
      '조회 1,234, 좋아요 5, 시청 시간 집계 전(하루 이틀 걸립니다)',
    );
    expect(statsLine({ ...base, watchMinutes: 40.4, avgViewSec: 95 })).toBe('조회 1,234, 좋아요 5, 시청 40분, 평균 1분 35초');
  });
});

test('설정 값의 출처 글', () => {
  expect([sourceLabel('screen'), sourceLabel('env'), sourceLabel(null)]).toEqual(['저장됨', '.env 값 사용 중', '없음']);
});
