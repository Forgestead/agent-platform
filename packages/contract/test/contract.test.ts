import { describe, expect, test } from 'bun:test';

import { appUrl, localPath, readBase } from '../src/base.ts';
import { buildStatus, clip } from '../src/build.ts';
import { compatibility, CONTRACT_VERSION, type Manifest, validPlatformId } from '../src/manifest.ts';
import { LIST_MAX, parseManifest, parseStatus } from '../src/parse.ts';
import { blockedOnPhone, matches, validPattern } from '../src/phone.ts';
import type { Status } from '../src/status.ts';

const manifest: Manifest = {
  contract: CONTRACT_VERSION,
  id: 'toy',
  name: 'Toy Agent',
  label: '장난감',
  version: '1.2.3',
  icon: 'M4 7h16M4 12h10',
  home: '/home',
  phone: { block: ['/api/system/**', '/api/projects/*'], allow: ['/api/system/ping'] },
};
const at = '2026-12-23T04:00:00.000Z';
const status: Status = {
  contract: CONTRACT_VERSION,
  health: { state: 'ok', message: null },
  turns: [{ id: 'issue-3', title: '로그인 고치기', href: '/agent?s=3', at, ask: '설계 확인', place: 'acme/shop' }],
  jobs: [{ id: 'job-1', title: '분석', href: '/agent', at, state: 'running', place: null }],
  notices: [{ id: 'n-1', title: '끝났습니다', href: '/agent', at, level: 'ok', push: '끝난 이슈' }],
};
const problems = (r: ReturnType<typeof parseManifest> | ReturnType<typeof parseStatus>): string[] =>
  r.ok ? [] : r.problems.map((p) => p.split(':')[0]!);

describe('소개서', () => {
  test('맞는 것은 그대로, 모르는 칸이 있어도 받는다', () => {
    expect(parseManifest(manifest)).toEqual({ ok: true, value: manifest });
    expect(parseManifest({ ...manifest, later: 1 }).ok).toBe(true);
  });

  test('틀린 칸을 모두 알려 준다', () => {
    expect(problems(parseManifest(null))).toEqual(['응답']);
    expect(problems(parseManifest({ ...manifest, id: 'settings', label: '', icon: '"><script>', home: '//evil.example' }))).toEqual([
      'id',
      'label',
      'icon',
      'home',
    ]);
    expect(problems(parseManifest({ ...manifest, phone: { block: ['/other'], allow: 1 } }))).toEqual(['phone.block', 'phone.allow']);
  });

  test('포인트 색은 없어도 되고, 있으면 #rrggbb 만 받는다', () => {
    expect(parseManifest({ ...manifest, accent: { dark: '#1398ad', light: '#0B7A8F' } }).ok).toBe(true);
    expect(problems(parseManifest({ ...manifest, accent: { dark: 'red;background:url(//x)' } }))).toEqual(['accent.dark', 'accent.light']);
    expect(problems(parseManifest({ ...manifest, accent: null }))).toEqual(['accent']);
  });

  test('바로 가기는 없어도 되고, 있으면 플랫폼 안의 경로로 네 개까지', () => {
    const go = { label: '이슈', href: '/agent' };
    expect(parseManifest({ ...manifest, shortcuts: [go] }).ok).toBe(true);
    expect(problems(parseManifest({ ...manifest, shortcuts: [{ label: '', href: 'https://evil.example' }] }))).toEqual([
      'shortcuts[0].label',
      'shortcuts[0].href',
    ]);
    expect(problems(parseManifest({ ...manifest, shortcuts: [go, go, go, go, go] }))).toEqual(['shortcuts']);
  });

  test('틀이 쓰는 주소는 플랫폼 이름이 될 수 없다', () => {
    expect(['dev', 'research', 'video', 'my-tool'].every(validPlatformId)).toBe(true);
    expect(['api', 'mobile', 'Dev', '../x', ''].some(validPlatformId)).toBe(false);
  });

  test('약속이 다르면 어느 쪽을 올릴지 알려 준다', () => {
    expect([compatibility(2, 2), compatibility(1, 2), compatibility(3, 2)]).toEqual(['ok', 'update-platform', 'update-shell']);
  });
});

describe('상태', () => {
  test('맞는 것은 그대로', () => {
    expect(parseStatus(status)).toEqual({ ok: true, value: status });
  });

  test('사용량은 없어도 되고, 있으면 모양을 본다', () => {
    const at = '2026-12-23T00:00:00.000Z';
    const window = { id: '5h', percent: 40, resetsAt: null };
    expect(parseStatus({ ...status, usage: { at, windows: [window] } }).ok).toBe(true);
    expect(problems(parseStatus({ ...status, usage: null }))).toEqual(['usage', 'usage.windows']);
    expect(problems(parseStatus({ ...status, usage: { at, windows: [{ ...window, percent: 101 }] } }))).toEqual([
      'usage.windows[0].percent',
    ]);
    expect(problems(parseStatus({ ...status, usage: { at, windows: [window, window] } }))).toEqual(['usage.windows']);
  });

  test('경로가 밖을 가리키거나 시각, 갈래가 틀리면 받지 않는다', () => {
    const job = status.jobs[0]!;
    expect(problems(parseStatus({ ...status, jobs: [{ ...job, href: '/\\evil.example', at: '어제', state: 'done' }] }))).toEqual([
      'jobs[0].href',
      'jobs[0].at',
      'jobs[0].state',
    ]);
  });

  test('폰 알림의 종류는 없어도 되지만, 있으면 아는 것이어야 한다', () => {
    const notice = status.notices[0]!;
    expect(problems(parseStatus({ ...status, notices: [{ ...notice, pushKind: 'done' }] }))).toEqual([]);
    expect(problems(parseStatus({ ...status, notices: [{ ...notice, pushKind: 'x' }] }))).toEqual(['notices[0].pushKind']);
  });

  test('id 가 겹치거나 목록이 너무 길면 받지 않는다', () => {
    const turn = status.turns[0]!;
    expect(problems(parseStatus({ ...status, turns: [turn, turn] }))).toEqual(['turns']);
    const many = Array.from({ length: LIST_MAX + 1 }, (_, i) => ({ ...turn, id: `t-${i}` }));
    expect(problems(parseStatus({ ...status, turns: many }))).toEqual(['turns']);
  });
});

describe('폰에서 막기', () => {
  test('경로 꼴', () => {
    expect(matches('/api/a/**', '/api/a')).toBe(true);
    expect(matches('/api/a/**', '/api/a/b/c')).toBe(true);
    expect(matches('/api/a/**', '/api/ab')).toBe(false);
    expect(matches('/api/a/*', '/api/a/7')).toBe(true);
    expect(matches('/api/a/*', '/api/a/7/chat')).toBe(false);
    expect(validPattern('/api/../x')).toBe(false);
  });

  test('읽기는 두고 바꾸는 것만 막는다. 여는 것이 먼저다', () => {
    expect(blockedOnPhone(manifest.phone, 'GET', '/api/system/restart')).toBe(false);
    expect(blockedOnPhone(manifest.phone, 'POST', '/api/system/restart')).toBe(true);
    expect(blockedOnPhone(manifest.phone, 'post', '/API/System/restart/')).toBe(true);
    expect(blockedOnPhone(manifest.phone, 'POST', '/api/system/ping')).toBe(false);
    expect(blockedOnPhone(manifest.phone, 'DELETE', '/api/projects/3')).toBe(true);
    expect(blockedOnPhone(manifest.phone, 'POST', '/api/projects/3/chat')).toBe(false);
  });
});

describe('상태 만들기', () => {
  const later = '2026-12-23T05:00:00.000Z';

  test('차례를 맞춘다: 내 차례는 오래된 것부터, 도는 작업 먼저, 알림은 새것부터', () => {
    const [turn, job, notice] = [status.turns[0]!, status.jobs[0]!, status.notices[0]!];
    const built = buildStatus({
      ...status,
      turns: [{ ...turn, id: 'new', at: later }, turn],
      jobs: [
        { ...job, id: 'wait', state: 'queued' },
        { ...job, at: later },
      ],
      notices: [notice, { ...notice, id: 'new', at: later }],
    });
    expect([built.turns, built.jobs, built.notices].map((l) => l.map((i) => i.id))).toEqual([
      ['new', 'issue-3'].reverse(),
      ['job-1', 'wait'],
      ['new', 'n-1'],
    ]);
  });

  test('상한을 넘는 글과 목록을 잘라 늘 점검을 지난다', () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ ...status.notices[0]!, id: `n-${i}`, title: '가'.repeat(400) }));
    const built = buildStatus({
      health: { state: 'error', message: ' ' },
      turns: [{ ...status.turns[0]!, title: ' \n ', ask: '나'.repeat(99), place: ' ' }],
      jobs: many.map((n) => ({ ...status.jobs[0]!, id: n.id, place: '다'.repeat(300) })),
      notices: many,
    });
    expect(problems(parseStatus(built))).toEqual([]);
    expect(built.turns[0]).toMatchObject({ title: '(제목 없음)', place: null });
  });

  test('자를 때 글자를 반으로 가르지 않는다', () => {
    expect(clip('ab😀cd', 4)).toBe('ab…');
    expect(clip('두 줄\n  글', 10)).toBe('두 줄 글');
  });
});

describe('화면 주소의 앞부분', () => {
  test('붙이고 뗀다. 혼자 띄우면 그대로', () => {
    expect([
      appUrl('/agent#s=1', '/dev'),
      appUrl('#maintain', '/dev'),
      appUrl('https://a.example/', '/dev'),
      appUrl('//a.example', '/dev'),
    ]).toEqual(['/dev/agent#s=1', '#maintain', 'https://a.example/', '//a.example']);
    expect([appUrl('/agent', ''), localPath('/agent', '')]).toEqual(['/agent', '/agent']);
    expect(['/dev', '/dev/', '/dev/agent', '/device/agent', '/research/'].map((p) => localPath(p, '/dev'))).toEqual([
      '/',
      '/',
      '/agent',
      null,
      null,
    ]);
  });

  test('틀이 넣은 꼴만 받는다', () => {
    expect(['/dev', null, '', 'dev', '/dev/', '//evil.example', '/a/b'].map(readBase)).toEqual(['/dev', '', '', '', '', '', '']);
  });
});
