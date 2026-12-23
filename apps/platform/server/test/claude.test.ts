import { describe, expect, test } from 'bun:test';

import { Claude, type ClaudeDeps, parseAuth } from '../src/claude.ts';

function rig(over: Partial<ClaudeDeps> = {}) {
  const st = { now: 1_000, calls: 0, path: '/bin/claude' as string | null };
  const claude = new Claude({
    locate: () => st.path,
    version: () => {
      st.calls += 1;
      return Promise.resolve('2.1.357');
    },
    auth: () => Promise.resolve('{"loggedIn":true,"subscriptionType":"max","email":"a@b.c"}'),
    now: () => st.now,
    ...over,
  });
  return { claude, st };
}

describe('Claude Code 연결', () => {
  test('버전과 로그인 방식만 싣고 이메일은 싣지 않는다', async () => {
    const view = await rig().claude.view();
    expect(view).toEqual({ state: 'connected', version: '2.1.357', path: '/bin/claude', account: 'Claude Max', checkedAt: 1_000 });
  });

  test('5분 안에는 앞 값을 쓰고, 확인을 누르면 바로 본다. 함께 물으면 한 번만 띄운다', async () => {
    const { claude, st } = rig();
    await Promise.all([claude.view(), claude.view()]);
    st.now += 60_000;
    await claude.view();
    expect(st.calls).toBe(1);
    await claude.check();
    expect(st.calls).toBe(2);
    st.now += 6 * 60_000;
    await claude.view();
    expect(st.calls).toBe(3);
  });

  test('없거나 돌지 않으면 missing, 뒤에 설치하면 찾는다', async () => {
    const { claude, st } = rig();
    st.path = null;
    expect(await claude.check()).toMatchObject({ state: 'missing', version: null, path: null });
    st.path = '/bin/claude';
    expect(await claude.check()).toMatchObject({ state: 'connected' });
    expect(await rig({ version: () => Promise.resolve(null) }).claude.view()).toMatchObject({ state: 'missing', path: '/bin/claude' });
  });

  test('로그인 답 읽기', () => {
    expect(parseAuth('{"loggedIn":false,"authMethod":"none"}')).toEqual({ state: 'signed-out', account: null });
    expect(parseAuth('{"loggedIn":true,"authMethod":"api_key"}')).toEqual({ state: 'connected', account: 'API key' });
    expect(parseAuth('{"loggedIn":true,"authMethod":"oauth_token"}')).toEqual({ state: 'connected', account: null });
    for (const odd of [null, '', 'error: unknown command', 'null', '{}']) {
      expect(parseAuth(odd)).toEqual({ state: 'unknown', account: null });
    }
  });
});
