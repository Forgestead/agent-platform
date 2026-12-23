import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import { describe, expect, test } from 'bun:test';

import { ago, isOn, jobsOf, noticesOf, troublesOf, turnsOf, until, usageOf } from '../src/lib/overview.ts';
import { railItems } from '../src/rail/items.ts';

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
  home: `/${id}/`,
  problem: null,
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
        notices: [{ ...item('n1', 1), level: 'ok', push: null }],
      },
    }),
    platform('research', {
      status: {
        ...base,
        health: { state: 'limited', message: null },
        turns: [{ ...item('r1', 2), ask: '승인' }],
        jobs: [{ ...item('r1', 3), state: 'running' }],
        notices: [{ ...item('n2', 7), level: 'warn', push: null }],
      },
    }),
    platform('video', { state: 'missing', status: null, icon: null }),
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
  test('내 차례는 오래된 것부터, 작업은 도는 것부터, 알림은 새것부터', () => {
    expect(turnsOf(view).map((t) => t.id)).toEqual(['r1', 'd1']);
    expect(jobsOf(view).map((j) => j.id)).toEqual(['r1', 'r2', 'q']);
    expect(noticesOf(view).map((n) => [n.id, n.platform.id])).toEqual([
      ['n2', 'research'],
      ['n1', 'dev'],
    ]);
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
    ]).toEqual(['10분 뒤', '1시간 30분 뒤', '5시간 뒤']);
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

describe('왼쪽 메뉴', () => {
  const last = (id: string): string | null => (id === 'dev' ? '/dev/agent#s=1' : null);

  test('설치된 것만 보이고, 다른 플랫폼은 보던 자리로 간다', () => {
    const { top } = railItems(view, '/research/lab', last);
    expect(top.map((i) => [i.id, i.href, i.count, i.current])).toEqual([
      ['home', '/', 2, false],
      ['dev', '/dev/agent#s=1', 1, false],
      ['research', '/research/', 1, true],
    ]);
    expect(railItems(view, '/dev/agent', last).top[1]).toMatchObject({ href: '/dev/', current: true });
  });

  test('틀의 화면과, 아직 읽지 못했을 때', () => {
    const { top, bottom } = railItems(null, '/platforms', last);
    expect(top).toMatchObject([{ id: 'home', current: false }]);
    expect(bottom.map((i) => i.current)).toEqual([false, false, true]);
    expect(railItems(null, '/', last).top[0]!.current).toBe(true);
  });
});
