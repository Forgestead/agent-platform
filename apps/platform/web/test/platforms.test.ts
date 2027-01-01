import type { OverviewView, PlatformOverview } from '@api/overview.ts';
import type { PlatformUpdate, UpdatesView } from '@api/updates.ts';
import { describe, expect, test } from 'bun:test';

import { findModules, linkedTo, modulesOf, ROW, sides, wire, WIRE_WIDTH } from '../src/lib/platforms.ts';

type Id = PlatformOverview['id'];
const LABEL: Readonly<Record<Id, string>> = { dev: '개발', research: '연구', video: '영상' };
const platform = (id: Id, state: PlatformOverview['state']): PlatformOverview => ({
  id,
  name: `${id} agent`,
  label: LABEL[id],
  state,
  version: null,
  port: null,
  external: false,
  enabled: false,
  error: null,
  output: [],
  icon: null,
  accent: null,
  home: `/${id}/`,
  shortcuts: [],
  search: null,
  problem: null,
  notices: [],
  status: null,
});
const view: OverviewView = { platforms: [platform('dev', 'running'), platform('research', 'missing'), platform('video', 'missing')] };
const updates = (job: PlatformUpdate['job']): UpdatesView => ({
  managed: true,
  shell: { version: '1.0.0', newer: null },
  checkedAt: null,
  problem: null,
  platforms: [{ id: 'video', installed: null, latest: { version: '1.0.0', bytes: 1 }, outdated: false, job, error: null }],
});
const ids = (list: readonly { readonly p: PlatformOverview }[]): string[] => list.map((m) => m.p.id);

describe('설정의 플랫폼', () => {
  test('설치한 것과 설치할 수 있는 것을 나누고, 설치하는 중이면 설치한 쪽에 둔다', () => {
    expect(ids(modulesOf(view, null).mine)).toEqual(['dev']);
    expect(ids(modulesOf(view, updates(null)).free)).toEqual(['research', 'video']);
    expect(ids(modulesOf(view, updates({ phase: 'downloading', percent: 3 })).mine)).toEqual(['dev', 'video']);
  });

  test('켜진 적이 없으면 아이콘과 색을 소개에서 가져온다', () => {
    const [research] = modulesOf(view, null).free;
    expect(research?.p.icon).toBeString();
    expect(research?.p.accent).not.toBeNull();
  });

  test('검색은 이름과 하는 일에서 찾는다', () => {
    const { free } = modulesOf(view, null);
    expect(ids(findModules(free, ' '))).toEqual(['research', 'video']);
    expect(ids(findModules(free, '원고'))).toEqual(['research']);
    expect(ids(findModules(free, '유튜브 영상'))).toEqual(['video']);
    expect(ids(findModules(free, '개발'))).toEqual([]);
  });

  test('양쪽에 번갈아 놓고, 선은 칸의 가운데에서 Forgestead 로 간다', () => {
    expect(sides(['a', 'b', 'c'])).toEqual([['a', 'c'], ['b']]);
    expect(wire(0, 2, ROW * 2, 'left').y).toBe(ROW / 2);
    expect(wire(0, 1, ROW * 2, 'right')).toEqual({
      y: ROW,
      d: `M${WIRE_WIDTH} ${ROW}C56 ${ROW} 64 ${ROW} 0 ${ROW}`,
    });
  });

  test('함께 쓰는 플랫폼의 이름을 조사에 맞춰 적는다', () => {
    expect(linkedTo(['연구', '영상'])).toBe('연구, 영상과 연결');
    expect(linkedTo(['연구'])).toBe('연구와 연결');
    expect(linkedTo([])).toBe('');
  });
});
