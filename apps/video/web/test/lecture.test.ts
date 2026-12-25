import type { ChannelVideo, EpisodeView, Privacy } from '@api/lecture.ts';
import { describe, expect, test } from 'bun:test';

import { checkBadge } from '../src/lib/check.ts';
import {
  actionLabel,
  actionsOn,
  channelGroups,
  channelTotals,
  episodeActions,
  isPrimary,
  lectureSummary,
  onUpload,
  sourceLabel,
  statsLine,
  statusLabel,
  waitingTopicApproval,
} from '../src/lib/lecture.ts';
import { defaultPublishAt, inputValue, privacyText, whenText } from '../src/lib/publish.ts';
import { linePoints, nearest, placeText, scaleMax } from '../src/lib/retention.ts';

const VISUAL = { title: 'T', scenes: [] };

function ep(patch: Partial<EpisodeView>): EpisodeView {
  return {
    id: 1,
    projectId: 1,
    number: 1,
    source: 'NOTES',
    ownVideo: false,
    scriptVersion: null,
    title: '편',
    goal: '목표',
    covers: [],
    targetSec: 600,
    status: 'PLANNED',
    error: null,
    visual: null,
    check: null,
    narrationChars: 0,
    videoSec: null,
    videoUrl: null,
    posterUrl: null,
    youtube: null,
    createdAt: 0,
    ...patch,
  };
}

const YT = { videoId: 'v', url: 'https://youtu.be/v', uploadedAt: 0, publishAt: null, schedulable: true, thumbnailError: null };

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

  test('사람이 넣은 완성 파일은 다시 쓸 수 없고, 전에 만든 화면이 있으면 AI 영상으로 되돌릴 수 있다', () => {
    const own = ep({ status: 'RENDERED', ownVideo: true, videoSec: 60 });
    expect(episodeActions(own, true)).toEqual(['upload']);
    expect(episodeActions({ ...own, status: 'FAILED' }, true)).toEqual(['upload']);
    const both = { ...own, visual: VISUAL };
    expect(episodeActions(both, true)).toEqual(['upload', 'rerender']);
    expect(actionLabel('rerender', both)).toBe('AI 영상으로 되돌리기');
  });

  test('대본으로 만든 영상은 대본이 아니라 화면 구성을 다시 만든다고 적는다', () => {
    const single = ep({ source: 'SCRIPT', status: 'WRITTEN', visual: VISUAL });
    expect([statusLabel(single), actionLabel('approve', single), actionLabel('rewrite', single)]).toEqual([
      '화면 구성 완료',
      '승인하고 영상 생성',
      '화면 다시 구성',
    ]);
    expect([statusLabel(ep({})), actionLabel('rewrite', ep({}))]).toEqual(['주제 확정', '대본 다시 생성']);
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

describe('단계 화면', () => {
  const rendered = ep({ status: 'RENDERED', visual: VISUAL, videoSec: 600 });
  const up = ep({ status: 'UPLOADED', visual: VISUAL, videoSec: 600, youtube: { ...YT, privacy: 'private' } });

  test('유튜브에 하는 일은 업로드에만, 나머지는 영상 만들기에만 있고 빠지는 단추가 없다', () => {
    for (const e of [ep({}), rendered, up, ep({ status: 'FAILED', videoSec: 600, visual: VISUAL })]) {
      const [make, upload] = [actionsOn('lecture', e, true), actionsOn('upload', e, true)];
      expect([...make, ...upload].sort()).toEqual([...episodeActions(e, true)].sort());
    }
    expect(actionsOn('lecture', up, true)).toEqual(['rerender', 'rewrite']);
    expect(actionsOn('upload', up, true)).toEqual(['publish']);
  });

  test('이미 만든 것을 다시 만드는 단추는 강조하지 않는다', () => {
    expect(isPrimary('rewrite', ep({}))).toBe(true);
    expect(isPrimary('rewrite', rendered)).toBe(false);
    expect(isPrimary('rerender', rendered)).toBe(false);
    expect(isPrimary('unpublish', up)).toBe(false);
    expect(isPrimary('upload', rendered)).toBe(true);
  });

  test('업로드에는 영상이 있거나 이미 업로드한 편만', () => {
    // 대본을 고쳐 영상이 없어졌어도 유튜브의 영상은 관리할 수 있어야 한다
    expect([ep({}), rendered, { ...up, videoSec: null }].map(onUpload)).toEqual([false, true, true]);
  });
});

describe('채널', () => {
  const video = (episodeId: number, course: string, privacy: Privacy): ChannelVideo => ({
    episodeId,
    projectId: 1,
    projectName: 'P',
    number: episodeId,
    title: 'T',
    videoSec: 60,
    posterUrl: '/p.png',
    course,
    playlistUrl: null,
    youtube: { ...YT, privacy },
  });

  test('과목별로 묶고, 고른 공개 범위만 남긴다', () => {
    const list = [video(3, '나', 'private'), video(2, '가', 'public'), video(1, '나', 'public')];
    const ids = (filter: Privacy | null) => channelGroups(list, filter).map((g) => [g.course, g.videos.map((v) => v.episodeId)]);
    expect(ids(null)).toEqual([
      ['나', [3, 1]],
      ['가', [2]],
    ]);
    expect(ids('public')).toEqual([
      ['가', [2]],
      ['나', [1]],
    ]);
  });

  test('합계의 시청 시간은 집계된 것만 더하고, 하나도 없으면 null', () => {
    const base = { episodeId: 1, videoId: 'v', views: 10, likes: 1, avgViewSec: null, avgViewPct: null, title: null, found: true };
    expect(channelTotals([{ ...base, watchMinutes: null }])).toEqual({ views: 10, likes: 1, watchMinutes: null });
    expect(
      channelTotals([
        { ...base, watchMinutes: null },
        { ...base, watchMinutes: 5 },
      ]),
    ).toEqual({ views: 20, likes: 2, watchMinutes: 5 });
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
    const base = { episodeId: 1, videoId: 'v', views: 1234, likes: 5, title: null, found: true };
    expect(statsLine(undefined)).toBe('통계 없음');
    expect(statsLine({ ...base, found: false, watchMinutes: null, avgViewSec: null, avgViewPct: null })).toContain('삭제');
    expect(statsLine({ ...base, watchMinutes: null, avgViewSec: null, avgViewPct: null })).toBe(
      '조회 1,234, 좋아요 5, 시청 시간 집계 전(1~2일 소요)',
    );
    expect(statsLine({ ...base, watchMinutes: 40.4, avgViewSec: 95, avgViewPct: 47.6 })).toBe(
      '조회 1,234, 좋아요 5, 시청 40분, 평균 1분 35초(48%)',
    );
  });
});

describe('공개 예약과 시청 지속', () => {
  const now = new Date(2026, 11, 25, 9, 30).getTime();

  test('예약하면 비공개 대신 예약으로 적고, 공개로 전환을 강조하지 않는다', () => {
    const scheduled = { ...YT, privacy: 'private' as const, publishAt: now };
    expect([privacyText(scheduled), privacyText({ ...scheduled, publishAt: null })]).toEqual(['공개 예약', '비공개']);
    const up = ep({ status: 'UPLOADED', visual: VISUAL, videoSec: 600, youtube: scheduled });
    expect(isPrimary('publish', up)).toBe(false);
    expect(isPrimary('publish', { ...up, youtube: { ...scheduled, publishAt: null } })).toBe(true);
  });

  test('예약 칸은 이 PC 의 시간대로 내일 오후 6시부터 시작한다', () => {
    expect(inputValue(defaultPublishAt(now))).toBe('2026-12-26T18:00');
    expect(new Date(inputValue(now)).getTime()).toBe(now);
    expect(whenText(defaultPublishAt(now), now)).toContain('12월 26일');
    expect(whenText(now, new Date(2027, 0, 1).getTime())).toContain('2026년');
  });

  test('다시 본 구간이 있으면 축을 늘리고, 가까운 점을 고른다', () => {
    const points = [
      { at: 0.1, watch: 1.05 },
      { at: 0.5, watch: 0.6 },
      { at: 1, watch: 0.3 },
    ];
    expect(scaleMax(points)).toBe(1.2);
    expect(linePoints(points, 1.2)).toBe('10.00,12.50 50.00,50.00 100.00,75.00');
    expect([nearest(points, 0), nearest(points, 0.6), nearest(points, 2)]).toEqual([0, 1, 2]);
    expect([placeText(0.5, 200), placeText(0.5, null)]).toEqual(['1분 40초', '50%']);
  });
});

test('설정 값의 출처 글', () => {
  expect([sourceLabel('screen'), sourceLabel('env'), sourceLabel(null)]).toEqual(['저장됨', '.env 값 사용 중', '없음']);
});

describe('내용 검증', () => {
  const finding = { item: 's', quote: '말', verdict: 'CONFLICT', reason: '다름', source: '노트', suggestion: '고침' } as const;
  const check = { id: 1, jobId: 1, status: 'FOUND', summary: '대조', findings: [finding], fixed: [], error: null, createdAt: 0 } as const;

  test('검증하는 동안은 단추가 없고, 지적이 있으면 반영이 주 단추라 영상 생성은 강조하지 않는다', () => {
    expect(episodeActions(ep({ status: 'CHECKING', visual: VISUAL }), true)).toEqual([]);
    const found = ep({ status: 'WRITTEN', visual: VISUAL, check });
    expect([actionLabel('approve', found), isPrimary('approve', found)]).toEqual(['그대로 영상 생성', false]);
    const failed = ep({ status: 'WRITTEN', visual: VISUAL, check: { ...check, status: 'FAILED', findings: [] } });
    expect([actionLabel('approve', failed), isPrimary('approve', failed)]).toEqual(['그대로 영상 생성', true]);
  });

  test('배지는 상태를 글로 적는다', () => {
    expect([checkBadge(null).label, checkBadge(check).label]).toEqual(['검증 전', '지적 1개']);
  });
});
