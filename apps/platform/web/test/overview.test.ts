import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import { describe, expect, test } from 'bun:test';

import { ago, claudeBadge, isOn, jobsOf, noticesOf, projectsOf, troublesOf, turnsOf, until, usageOf, weekOf } from '../src/lib/overview.ts';
import { recapOf, visit } from '../src/lib/recap.ts';
import { railItems, railUsage } from '../src/rail/items.ts';

const at = (min: number): string => new Date(Date.UTC(2026, 11, 23, 0, min)).toISOString();
const item = (id: string, min: number) => ({ id, title: id, href: `/x/${id}`, at: at(min), place: null });
const platform = (id: 'dev' | 'research' | 'video', over: Partial<PlatformOverview> = {}): PlatformOverview => ({
  id,
  name: `${id} agent`,
  label: id,
  state: 'running',
  version: '1.0.0',
  port: 1,
  external: false,
  enabled: true,
  error: null,
  output: [],
  icon: 'M0 0',
  accent: null,
  home: `/${id}/`,
  shortcuts: [],
  search: null,
  problem: null,
  notices: [],
  status: { contract: 1, health: { state: 'ok', message: null }, turns: [], jobs: [], notices: [] },
  ...over,
});
const base = platform('dev').status!;
const view: OverviewView = {
  platforms: [
    platform('dev', {
      status: {
        ...base,
        turns: [{ ...item('d1', 5), ask: '확인' }],
        jobs: [
          { ...item('q', 1), state: 'queued' },
          { ...item('r2', 9), state: 'running' },
        ],
      },
      notices: [{ ...item('n1', 1), level: 'ok', push: null }],
    }),
    platform('research', {
      status: {
        ...base,
        health: { state: 'limited', message: null },
        turns: [{ ...item('r1', 2), ask: '승인' }],
        jobs: [{ ...item('r1', 3), state: 'running' }],
      },
      notices: [{ ...item('n2', 7), level: 'warn', push: null }],
    }),
    platform('video', { state: 'missing', status: null, icon: null, notices: [{ ...item('n3', 3), level: 'info', push: null }] }),
  ],
};

describe('활성화 스위치', () => {
  test('도는 것과 켜는 중인 것은 켜짐, 실패는 쓰기로 했으면 켜짐, 스스로 꺼진 것은 꺼짐', () => {
    const at = (state: PlatformOverview['state'], enabled: boolean) => isOn({ ...view.platforms[0]!, state, enabled });
    expect([at('running', false), at('starting', true), at('failed', true)]).toEqual([true, true, true]);
    expect([at('stopped', true), at('stopping', true), at('failed', false)]).toEqual([false, false, false]);
  });
});

describe('여러 플랫폼을 하나로', () => {
  test('내 차례는 오래된 것부터, 작업은 도는 것부터, 알림은 꺼진 플랫폼의 것까지 새것부터', () => {
    expect(turnsOf(view).map((t) => t.id)).toEqual(['r1', 'd1']);
    expect(jobsOf(view).map((j) => j.id)).toEqual(['r1', 'r2', 'q']);
    expect(noticesOf(view).map((n) => [n.id, n.platform.id])).toEqual([
      ['n2', 'research'],
      ['n3', 'video'],
      ['n1', 'dev'],
    ]);
  });

  test('프로젝트는 사람이 할 것부터, 그 안에서는 최근에 움직인 것부터. 알려 주는 플랫폼이 없으면 null', () => {
    const project = (id: string, min: number, mine: boolean | null) => ({
      ...item(id, min),
      steps: [],
      step: null,
      now: null,
      next: mine === null ? null : { text: '승인', href: '/', mine },
      auto: null,
    });
    const v = {
      platforms: [
        platform('dev', { status: { ...base, projects: [project('a', 1, true), project('b', 9, null)] } }),
        platform('research', { status: { ...base, projects: [project('c', 5, false), project('d', 3, true)] } }),
      ],
    };
    expect(projectsOf(v)!.map((p) => p.id)).toEqual(['d', 'a', 'b', 'c']);
    expect(projectsOf(view)).toBeNull();
  });

  test('손봐야 할 플랫폼만 알린다', () => {
    expect(troublesOf(view).map((t) => [t.platform.id, t.level])).toEqual([['research', 'warn']]);
    const failed = { platforms: [platform('dev', { state: 'failed', status: null, error: '포트가 겹칩니다' })] };
    expect(troublesOf(failed)).toMatchObject([{ level: 'err', text: '포트가 겹칩니다' }]);
  });

  test('사용량은 가장 새것을 쓰고, 이미 다시 찬 창은 뺀다', () => {
    const now = Date.parse(at(30));
    const known = (minute: number, percent: number, resetsAt: string | null) =>
      platform('dev', { status: { ...base, usage: { at: at(minute), windows: [{ id: '5h', percent, resetsAt }] } } });
    expect(usageOf(view, now)).toBeNull();
    expect(usageOf({ platforms: [known(1, 10, null), known(5, 20, at(40)), platform('video')] }, now)?.windows).toMatchObject([
      { percent: 20 },
    ]);
    expect(usageOf({ platforms: [known(5, 20, at(29))] }, now)).toBeNull();
    expect([
      until(at(40), now),
      until(new Date(now + 90 * 60_000).toISOString(), now),
      until(new Date(now + 5 * 3_600_000).toISOString(), now),
    ]).toEqual(['10분 후', '1시간 30분 후', '5시간 후']);
  });

  test('최근 7일: 작업 결과만 날짜와 플랫폼으로 세고, 목록이 꽉 찼으면 더 있다고 알린다', () => {
    const now = new Date(2026, 11, 24, 9).getTime();
    const note = (id: string, day: number, over: object = {}) => ({
      ...item(id, 0),
      at: new Date(2026, 11, day, 12).toISOString(),
      level: 'ok' as const,
      push: 'x',
      pushKind: 'done' as const,
      ...over,
    });
    const dev = [note('a', 23), note('b', 23, { level: 'error' }), note('old', 17), note('info', 23, { pushKind: 'note' })];
    const v: OverviewView = { platforms: [platform('dev', { notices: dev }), platform('video', { notices: [note('c', 18)] })] };
    const week = weekOf(v, now);
    expect(week.days.map((d) => d.counts)).toEqual([
      [0, 1],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [2, 0],
      [0, 0],
    ]);
    expect([week.total, week.failed, week.more, week.platforms.map((p) => p.total)]).toEqual([3, 1, false, [2, 1]]);
    const full = Array.from({ length: 60 }, (_, i) => note(`n${i}`, 23));
    expect(weekOf({ platforms: [platform('dev', { notices: full })] }, now).more).toBe(true);
  });

  test('지난 시간', () => {
    const now = Date.parse(at(0)) + 3 * 86_400_000;
    expect([ago(at(0), now), ago(new Date(now - 90 * 60_000).toISOString(), now), ago(new Date(now + 5000).toISOString(), now)]).toEqual([
      '3일 전',
      '1시간 전',
      '방금',
    ]);
  });
});

describe('Claude Code', () => {
  test('배지: 한도로 쉬는 플랫폼이 있으면 연결되어 있어도 알리고, 연결되지 않은 것이 먼저다', () => {
    const calm: OverviewView = { platforms: [platform('dev')] };
    expect(claudeBadge('connected', calm)).toEqual({ tone: 'ok', label: '연결됨' });
    expect(claudeBadge('unknown', calm).tone).toBe('');
    expect(claudeBadge('connected', view).tone).toBe('warn');
    expect(claudeBadge('signed-out', view)).toEqual({ tone: 'err', label: '로그인 필요' });
    expect(claudeBadge('missing', view).label).toBe('설치 필요');
  });

  test('메뉴의 사용량: 5시간 한도를 보이고 7일은 설명에만, 모르면 그리지 않는다', () => {
    const windows = [
      { id: '5h' as const, percent: 71.6, resetsAt: null },
      { id: '7d' as const, percent: 20, resetsAt: null },
    ];
    const v: OverviewView = { platforms: [platform('dev', { status: { ...base, usage: { at: at(1), windows } } })] };
    expect(railUsage(v, Date.parse(at(2)))).toEqual({ percent: 72, level: 'warn', title: 'Claude 사용량: 5시간 72%, 7일 20%' });
    expect([railUsage(view, 0), railUsage(null, 0)]).toEqual([null, null]);
  });
});

describe('왼쪽 메뉴', () => {
  const last = (id: string): string | null => (id === 'dev' ? '/dev/agent#s=1' : null);

  test('설치된 것만 보이고, 다른 플랫폼은 보던 자리로 간다', () => {
    const { top } = railItems(view, '/research/chat', last);
    expect(top.map((i) => [i.id, i.href, i.count, i.current])).toEqual([
      ['home', '/', 2, false],
      ['search', '/search', 0, false],
      ['dev', '/dev/agent#s=1', 1, false],
      ['research', '/research/', 1, true],
    ]);
    expect(railItems(view, '/dev/agent', last).top[2]).toMatchObject({ href: '/dev/', current: true });
  });

  test('틀의 화면과, 아직 읽지 못했을 때', () => {
    const { top, bottom } = railItems(null, '/platforms', last);
    expect(top).toMatchObject([
      { id: 'home', current: false },
      { id: 'search', current: false },
    ]);
    expect(bottom.map((i) => i.current)).toEqual([false, false, true, false]);
    expect(railItems(null, '/', last).top[0]!.current).toBe(true);
  });
});

describe('지난 방문 이후', () => {
  const HOUR = 3_600_000;

  test('자리를 비웠다 왔을 때만 기준을 옮긴다', () => {
    const first = visit(null, 0);
    expect(first).toEqual({ seen: 0, since: null });
    const back = visit(first, 5 * HOUR);
    expect(back).toEqual({ seen: 5 * HOUR, since: 0 });
    // 플랫폼에 다녀와도 그대로다
    expect(visit(back, 5 * HOUR + 60_000)).toEqual({ seen: 5 * HOUR + 60_000, since: 0 });
  });

  test('그 뒤로 끝난 작업과 새 확인할 일을 세고, 없으면 null', () => {
    const done = (id: string, min: number, level: 'ok' | 'error') => ({ ...item(id, min), level, push: null, pushKind: 'done' as const });
    const v: OverviewView = {
      platforms: [
        platform('dev', {
          notices: [done('old', 1, 'ok'), done('new', 8, 'ok'), done('bad', 9, 'error'), { ...item('n', 9), level: 'info', push: null }],
          status: { ...base, turns: [{ ...item('t', 7), ask: '확인' }] },
        }),
      ],
    };
    expect(recapOf(v, Date.parse(at(5)))).toEqual({ since: at(5), done: 1, failed: 1, turns: 1 });
    expect(recapOf(v, Date.parse(at(30)))).toBeNull();
    expect(recapOf(v, null)).toBeNull();
  });
});
