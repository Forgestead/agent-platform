import { describe, expect, test } from 'bun:test';

import { linkTarget, screenByKey, targetOf, titleOf } from '../src/shell/routes.ts';

const ORIGIN = 'http://127.0.0.1:8777';

describe('탭 이동의 목적지', () => {
  test('화면 주소·옛 문서 주소·절대 주소를 같은 화면으로, # 는 그대로', () => {
    expect(targetOf('/agent#ref=a%2Fb%2312', ORIGIN)).toMatchObject({ screen: { id: 'agent' }, hash: '#ref=a%2Fb%2312' });
    expect(targetOf('/plan#p=7', ORIGIN)).toMatchObject({ screen: { id: 'agent' }, hash: '#p=7' });
    expect(targetOf('/agent.html#ref=x', ORIGIN)).toMatchObject({ screen: { id: 'agent' }, hash: '#ref=x' });
    expect(targetOf(`${ORIGIN}/research`, ORIGIN)).toMatchObject({ screen: { id: 'research' }, hash: '' });
    expect(targetOf('/', ORIGIN)?.screen.id).toBe('home');
    expect(targetOf('/home#', ORIGIN)?.hash).toBe('');
  });

  test('화면이 아니면 null(다른 출처·API·알 수 없는 경로·알림의 #maintain)', () => {
    expect(targetOf('http://evil.example/agent', ORIGIN)).toBeNull();
    expect(targetOf('/api/agent/overview', ORIGIN)).toBeNull();
    expect(targetOf('/agent/x', ORIGIN)).toBeNull();
    expect(targetOf('/app/', ORIGIN)).toBeNull();
    expect(targetOf('http://[bad', ORIGIN)).toBeNull();
  });

  test('문서 안 링크: # 링크는 탭 이동이 아니고(홈으로 가지 않는다), 상대 주소는 지금 문서 기준', () => {
    const base = `${ORIGIN}/settings`;
    expect(linkTarget('#', base, ORIGIN)).toBeNull();
    expect(linkTarget('#maintain', base, ORIGIN)).toBeNull();
    expect(linkTarget('', base, ORIGIN)).toBeNull();
    expect(linkTarget('agent#ref=x', base, ORIGIN)).toMatchObject({ screen: { id: 'agent' }, hash: '#ref=x' });
    expect(linkTarget('/research.html', base, ORIGIN)?.screen.id).toBe('research');
    expect(linkTarget('https://github.com/a/b', base, ORIGIN)).toBeNull();
    expect(linkTarget('/api/bundle', base, ORIGIN)).toBeNull();
  });

  test('단축키와 제목', () => {
    expect(['1', '2', '3', '4'].map((k) => screenByKey(k)?.id)).toEqual(['home', 'agent', 'workspace', 'settings']);
    expect(screenByKey('5')).toBeNull();
    expect(titleOf(screenByKey('4')!)).toBe('설정 · Dev Agent');
  });

  test('옛 플랫폼 주소와 뺀 메신저 화면의 주소는 설정 화면으로 푼다', () => {
    const o = 'http://127.0.0.1:8777';
    expect(targetOf('/platform', o)?.screen.id).toBe('settings');
    expect(targetOf('/messenger', o)?.screen.id).toBe('settings');
    expect(targetOf('/platform.html#x', o)).toMatchObject({ screen: { id: 'settings', path: '/settings' }, hash: '#x' });
    expect(targetOf('/settings#s=mcp', o)).toMatchObject({ screen: { id: 'settings' }, hash: '#s=mcp' });
  });
});
