import { describe, expect, test } from 'bun:test';

import { ago, clip, count, duration, until } from '../src/lib/format.ts';
import { countOf, type HomeItem, mergeHome, quickStarts } from '../src/lib/home.ts';
import { href, idOf, pairCodeOf, parseRoute } from '../src/lib/route.ts';
import { resolveTheme } from '../src/lib/theme.ts';
import { mergeEvents, visibleEvents } from '../src/lib/timeline.ts';

const NOW = Date.parse('2026-12-22T12:00:00Z');

describe('글 꼴', () => {
  test('지난 시간은 ISO 와 밀리초를 모두 받는다', () => {
    expect(ago('2026-12-22T11:59:30Z', NOW)).toBe('방금');
    expect(ago(NOW - 5 * 60_000, NOW)).toBe('5분 전');
    expect(ago(NOW - 3 * 3_600_000, NOW)).toBe('3시간 전');
    expect(ago(NOW - 2 * 86_400_000, NOW)).toBe('2일 전');
    expect(ago(null, NOW)).toBe('');
    expect(ago('글', NOW)).toBe('');
  });
  test('남은 시간', () => {
    const after = (min: number): string => until(new Date(NOW + min * 60_000).toISOString(), NOW);
    expect([after(-5), after(12), after(120), after(131), after(3 * 1440)]).toEqual([
      '1분 후',
      '12분 후',
      '2시간 후',
      '2시간 11분 후',
      '3일 후',
    ]);
  });
  test('수, 길이, 자르기', () => {
    expect([count(950), count(12_345_678), count(250_000_000)]).toEqual(['950', '1,235만', '2.5억']);
    expect([duration(45), duration(120), duration(605)]).toEqual(['45초', '2분', '10분 5초']);
    expect(clip('  가\n나  다 ', 3)).toBe('가 나…');
  });
});

describe('화면 주소', () => {
  test('만든 주소를 그대로 읽는다', () => {
    const at = href('dev', 'start', 'acme/shop');
    expect(at).toBe('#/dev/start/acme%2Fshop');
    expect(parseRoute(at)).toEqual(['dev', 'start', 'acme/shop']);
    expect(parseRoute('#/%E0%A4%A')).toEqual(['%E0%A4%A']);
    expect(parseRoute('#pair=ABCD-EFGH')).toEqual([]);
  });
  test('QR 의 코드와 수 조각', () => {
    expect(pairCodeOf('#pair=ABCD-EFGH')).toBe('ABCD-EFGH');
    expect(pairCodeOf('#pair=<b>')).toBe('');
    expect([idOf('12'), idOf('1a'), idOf(undefined)]).toEqual([12, null, null]);
  });
});

describe('활동 기록', () => {
  const raw = (id: number, kind = 'TEXT') => ({ id, kind, message: `m${id}`, at: NOW });
  test('이어 받은 줄은 한 번만, 새것이 없으면 앞 목록 그대로', () => {
    const first = mergeEvents([], [raw(2), raw(1)]);
    const next = mergeEvents(first, [raw(2), raw(3)]);
    expect(first.map((l) => l.id)).toEqual([1, 2]);
    expect(next.map((l) => l.id)).toEqual([1, 2, 3]);
    expect(mergeEvents(next, [raw(3)])).toBe(next);
  });
  test('도구 줄 접기와 끝에서 자르기', () => {
    const lines = mergeEvents([], [raw(1), raw(2, 'TOOL'), raw(3, 'TOOL_RESULT'), raw(4)]);
    expect(visibleEvents(lines, false).map((l) => l.id)).toEqual([1, 4]);
    expect(visibleEvents(lines, true, 2).map((l) => l.id)).toEqual([3, 4]);
  });
});

test('홈은 플랫폼을 섞어 새것부터, 끝난 것은 열두 줄까지', () => {
  const item = (platform: HomeItem['platform'], at: number): HomeItem => ({
    platform,
    key: `${at}`,
    title: '',
    meta: '',
    label: '',
    tone: 'done',
    href: '#/',
    at,
  });
  const many = Array.from({ length: 10 }, (_, i) => item('dev', i * 2));
  const view = mergeHome([
    { todo: [item('dev', 1)], live: [], recent: many },
    { todo: [item('video', 5)], live: [], recent: many.map((i) => item('research', i.at + 1)) },
  ]);
  expect(view.todo.map((i) => i.platform)).toEqual(['video', 'dev']);
  expect(countOf(view, 'dev')).toEqual({ todo: 1, live: 0 });
  expect(view.recent.map((i) => i.at)).toEqual([19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8]);
});

test('새 작업은 실행 중인 플랫폼의 것만', () => {
  expect(quickStarts(['video']).map((q) => q.href)).toEqual(['#/video/new']);
  expect(quickStarts([])).toEqual([]);
});

test('테마는 고른 것이 먼저고, 시스템이면 기기를 따른다', () => {
  expect([resolveTheme('system', true), resolveTheme('system', false), resolveTheme('light', true), resolveTheme('dark', false)]).toEqual([
    'dark',
    'light',
    'light',
    'dark',
  ]);
});
