import type { DeviceHome } from '@api/mobile.ts';
import { describe, expect, test } from 'bun:test';

import { ago, clip, count, duration, until } from '../src/lib/format.ts';
import { homeView, phoneHref, quickStarts } from '../src/lib/home.ts';
import { pickProject } from '../src/lib/pick.ts';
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

describe('홈', () => {
  const at = '2026-12-22T00:00:00Z';
  const later = '2026-12-22T01:00:00Z';
  const turn = (id: string, href: string, when = at) => ({ id, title: id, href, at: when, ask: '확인', place: null });
  const home = (x: Partial<DeviceHome>): DeviceHome => ({ turns: [], projects: [], jobs: [], done: [], ...x });
  const project = (id: string, mine: boolean | null) => ({
    id,
    title: id,
    href: '/projects/1/script',
    at,
    steps: ['자료', '대본'],
    step: 1,
    now: null,
    next: mine === null ? null : { text: '대본 승인', mine },
  });

  test('플랫폼을 섞어 새것부터, 내 차례인 프로젝트를 먼저, 끝난 것은 열두 줄까지', () => {
    const many = (n: string) => Array.from({ length: 8 }, (_, i) => ({ id: `${n}${i}`, title: '', href: '/', at, failed: false }));
    const v = homeView({
      dev: home({ turns: [turn('plan-7-REVIEW', '/plan#p=7')], done: many('a') }),
      video: home({
        turns: [turn('version-1', '/projects/1/script', later)],
        projects: [project('project-1', false), project('project-2', true)],
        done: many('b'),
      }),
    });
    expect(v.todo.map((i) => [i.platform, i.href])).toEqual([
      ['video', '#/video/1/script'],
      ['dev', '#/dev/plan/7'],
    ]);
    expect(v.projects.map((p) => [p.id, p.next])).toEqual([
      ['project-2', '대본 승인'],
      ['project-1', null],
    ]);
    expect(v.done).toHaveLength(12);
  });

  test('PC 화면의 주소를 폰의 화면으로', () => {
    const to = (platform: 'dev' | 'research' | 'video', id: string, href: string) => phoneHref(platform, { id, href });
    expect([
      to('dev', 'candidate-4', '/home'),
      to('dev', 'issue-3-MERGE_WAIT', '/agent#s=3'),
      to('dev', '9', '/settings#s=system'),
    ]).toEqual(['#/dev/candidate/4', '#/dev/session/3', null]);
    expect([
      to('research', 'ask-1-17-0', '/?project=1&decide=ask-17-0'),
      // 주소에 decide 가 없는 옛 연구 플랫폼의 승인
      to('research', 'approval-9', '/?project=1'),
      to('research', 'experiment-6-2', '/experiments?project=1&id=6'),
      to('research', 'run-3', '/?project=1&task=3'),
      to('research', 'submit-1', '/?project=1&view=submit'),
      to('research', 'setup-1', '/start?project=1'),
      to('research', 'job-8', '/literature?project=1'),
    ]).toEqual([
      '#/research/1/decide/ask-17-0',
      '#/research/1/decide/approval-9',
      '#/research/1/experiment/6',
      '#/research/1/task/3',
      null,
      null,
      '#/research/job/8',
    ]);
    expect([
      to('video', 'script-5-12', '/projects/1/lecture'),
      to('video', 'publish-5', '/projects/1/upload'),
      to('video', 'topics-2', '/projects/1/topics'),
      to('video', 'question-2', '/projects/1/plan'),
      to('video', 'x', '/board'),
    ]).toEqual(['#/video/1/episode/5', '#/video/1/episode/5', '#/video/1', '#/video/1/plan', null]);
  });
});

test('프로젝트는 마지막에 본 것을, 없거나 사라졌으면 첫째를 연다', () => {
  const list = [{ id: 1 }, { id: 2 }];
  expect([pickProject(list, 2)?.id, pickProject(list, 9)?.id, pickProject(list, null)?.id, pickProject([], 2)]).toEqual([2, 1, 1, null]);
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
