import type { ProjectWatch } from '@api/watch.ts';
import { describe, expect, test } from 'bun:test';

import { checkedLine, chips, deployFailed, unreadableText } from '../src/screens/home/watch-view.ts';

const AT = '2026-12-25T00:00:00Z';
const project = (patch: Partial<ProjectWatch>): ProjectWatch => ({
  project: 'acme/shop',
  checkedAt: AT,
  error: null,
  release: null,
  deployments: [],
  ci: [],
  unreadable: [],
  ...patch,
});
const ci = (name: string, state: 'ok' | 'failed' | 'running') => ({ name, branch: 'main', state, url: `u-${name}`, at: AT });

describe('배포와 점검', () => {
  test('릴리스, 배포, CI 를 차례로 보인다', () => {
    const p = project({
      release: { tag: 'v1.2.0', url: 'r', at: AT, unreleased: 3 },
      deployments: [{ environment: 'production', state: 'failed', url: null, sha: 'abcdef1234', at: AT }],
      ci: [ci('ci', 'ok'), ci('release', 'running')],
    });
    expect(chips(p).map((c) => [c.cls, c.text])).toEqual([
      ['gray', '릴리스 v1.2.0 · 이후 커밋 3개'],
      ['err', '배포 production 실패'],
      ['ok', 'CI 통과'],
    ]);
    expect(deployFailed({ enabled: true, projects: [p], candidates: [] }, 'acme/shop')).toBe(true);
    expect(deployFailed(null, 'acme/shop')).toBe(false);
  });

  test('실패한 CI 는 수와 첫 실행의 주소를 준다', () => {
    expect(chips(project({ ci: [ci('ci', 'failed'), ci('e2e', 'failed'), ci('lint', 'ok')] }))).toEqual([
      { key: 'ci', cls: 'err', text: 'CI 실패 2개', title: 'ci (main), e2e (main)', url: 'u-ci' },
    ]);
  });

  test('확인하기 전과 기록이 없는 것을 가른다', () => {
    expect(chips(project({ checkedAt: null }))).toEqual([]);
    expect(checkedLine({ checkedAt: null, error: null })).toBe('확인 전');
    expect(checkedLine({ checkedAt: AT, error: '연결 실패' })).toBe('확인 실패');
    expect(chips(project({})).map((c) => c.text)).toEqual(['릴리스, 배포, CI 기록 없음']);
  });

  test('읽지 못한 것은 필요한 권한을 알린다', () => {
    expect(unreadableText([project({})])).toBe('');
    expect(unreadableText([project({ unreadable: ['deployments'] }), project({ unreadable: ['deployments', 'alerts'] })])).toBe(
      '배포, 보안 알림 정보를 불러오지 못했습니다. 토큰에 Deployments, Dependabot alerts 읽기 권한을 추가하면 보입니다.',
    );
  });
});
