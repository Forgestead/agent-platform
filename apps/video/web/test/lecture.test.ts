import { describe, expect, test } from 'bun:test';

import { checkBadge, reviewBadge } from '../src/lib/check.ts';
import { actionLabel, actionsOn, episodeActions, isPrimary, sourceLabel, statsLine, statusLabel } from '../src/lib/lecture.ts';
import { defaultPublishAt, inputValue, privacyText, whenText } from '../src/lib/publish.ts';
import { linePoints, nearest, placeText, scaleMax } from '../src/lib/retention.ts';
import { episode as ep, VISUAL, YT } from './episode.ts';

describe('영상 단추', () => {
  test('작업 중이면 단추가 없다', () => {
    for (const status of ['WRITING', 'RENDERING', 'UPLOADING'] as const) {
      expect(episodeActions(ep({ status, visual: VISUAL }), true)).toEqual([]);
    }
  });

  test('업로드 작업이 줄에서 기다리면 「업로드 중」이라고 적지 않는다', () => {
    expect(statusLabel(ep({ status: 'UPLOADING', uploadWaiting: true }))).toBe('업로드 대기 중');
    expect(statusLabel(ep({ status: 'UPLOADING' }))).toBe('업로드 중');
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
    expect([statusLabel(ep({})), actionLabel('rewrite', ep({}))]).toEqual(['주제 확정', '대본 만들기']);
  });

  test('올린 영상은 공개 범위 단추가 먼저고, 다시 만든 뒤에만 다시 올리기가 보인다', () => {
    const up = ep({ status: 'UPLOADED', visual: VISUAL, videoSec: 600, youtube: { ...YT, privacy: 'private' } });
    expect(episodeActions(up, true)[0]).toBe('publish');
    expect(episodeActions(up, true)).not.toContain('reupload');
    expect(episodeActions({ ...up, youtube: { ...YT, privacy: 'public' } }, true)[0]).toBe('unpublish');
    expect(episodeActions({ ...up, status: 'RENDERED' }, true)).toContain('reupload');
  });

  test('주제만 있거나 실패한 영상은 다시 쓰기', () => {
    expect(episodeActions(ep({}), true)).toEqual(['rewrite']);
    expect(episodeActions(ep({ status: 'FAILED' }), true)).toEqual(['rewrite']);
  });
});

describe('단계 화면', () => {
  const rendered = ep({ status: 'RENDERED', visual: VISUAL, videoSec: 600 });
  const up = ep({ status: 'UPLOADED', visual: VISUAL, videoSec: 600, youtube: { ...YT, privacy: 'private' } });

  test('어느 단추도 빠지지 않고 제 단계에 있다', () => {
    for (const e of [ep({}), rendered, up, ep({ status: 'FAILED', videoSec: 600, visual: VISUAL })]) {
      const shown = (['topic', 'script', 'making', 'upload'] as const).flatMap((step) => actionsOn(step, e, true));
      expect([...new Set(shown)].sort()).toEqual([...episodeActions(e, true)].sort());
    }
    expect([actionsOn('topic', ep({}), true), actionsOn('topic', rendered, true)]).toEqual([['rewrite'], []]);
    expect([actionsOn('script', up, true), actionsOn('making', up, true)]).toEqual([['rewrite'], ['rerender']]);
    expect(actionsOn('upload', up, true)).toEqual(['publish']);
    expect(actionsOn('finish', up, true)).toEqual(['rerender', 'rewrite']);
  });

  test('이미 만든 것을 다시 만드는 단추는 강조하지 않는다', () => {
    expect(isPrimary('rewrite', ep({}))).toBe(true);
    expect(isPrimary('rewrite', rendered)).toBe(false);
    expect(isPrimary('rerender', rendered)).toBe(false);
    expect(isPrimary('unpublish', up)).toBe(false);
    expect(isPrimary('upload', rendered)).toBe(true);
  });
});

describe('통계', () => {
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

  test('영상 검증의 지적이 남아도 같다', () => {
    const found = { scene: 's', beat: 1, kind: 'OVERLAP', reason: '겹침', suggestion: '옮김', still: null } as const;
    const base = { id: 2, jobId: 2, summary: '봄', opinions: [], fixed: [], error: null, createdAt: 0 };
    const review = { ...base, status: 'FOUND', findings: [found] } as const;
    expect(episodeActions(ep({ status: 'REVIEWING', visual: VISUAL }), true)).toEqual([]);
    const waiting = ep({ status: 'WRITTEN', visual: VISUAL, review });
    expect([actionLabel('approve', waiting), isPrimary('approve', waiting)]).toEqual(['그대로 영상 생성', false]);
    expect([reviewBadge(null), reviewBadge(review), reviewBadge({ ...review, status: 'ACCEPTED' })].map((b) => b.label)).toEqual([
      '검증 전',
      '지적 1개',
      '그대로 두기로 함',
    ]);
  });

  test('배지는 상태를 글로 적는다', () => {
    expect([checkBadge(null).label, checkBadge(check).label]).toEqual(['검증 전', '지적 1개']);
  });
});
