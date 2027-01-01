import { describe, expect, test } from 'bun:test';

import { appUrl, localPath, readBase } from '../src/base.ts';
import { buildStatus, clip, latest, nextTurn } from '../src/build.ts';
import { buildSearch, type SearchDoc } from '../src/build-search.ts';
import { compatibility, CONTRACT_VERSION, type Manifest, validPlatformId } from '../src/manifest.ts';
import { LIST_MAX, parseHarness, parseManifest, parseReceive, parseSearch, parseStatus } from '../src/parse.ts';
import { blockedOnPhone, matches, validPattern } from '../src/phone.ts';
import { HITS_MAX, searchTerms, SNIPPET_MAX } from '../src/search.ts';
import type { Project, Status } from '../src/status.ts';
import { parseTransfer, type Transfer, TRANSFER_BODY_MAX } from '../src/transfer.ts';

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

describe('프로젝트 현황', () => {
  const project: Project = {
    id: 'p-1',
    title: '배치 연구',
    href: '/?project=1',
    at,
    steps: ['주제', '실험'],
    step: 1,
    now: '표 정리',
    next: { text: '계획 승인', href: '/experiments', mine: true },
    auto: 'on',
  };
  const check = (over: object) => problems(parseStatus({ ...status, projects: [{ ...project, ...over }] }));

  test('없어도 되고, 있으면 모양을 본다', () => {
    expect(check({})).toEqual([]);
    expect(check({ steps: [], step: null, now: null, next: null, auto: null })).toEqual([]);
    expect(check({ step: 2 })).toEqual(['projects[0].step']);
    expect(check({ step: null })).toEqual(['projects[0].step']);
    expect(check({ steps: [], step: 0 })).toEqual(['projects[0].step']);
    expect(check({ steps: ['가'.repeat(13)], step: 0, auto: 'x' })).toEqual(['projects[0].steps', 'projects[0].auto']);
    expect(check({ next: { text: '', href: '//evil.example', mine: 1 } })).toEqual([
      'projects[0].next.text',
      'projects[0].next.href',
      'projects[0].next.mine',
    ]);
    expect(problems(parseStatus({ ...status, projects: null }))).toEqual(['projects']);
  });

  test('최근에 움직인 것부터 내고 긴 글은 자른다', () => {
    const later = '2026-12-23T05:00:00.000Z';
    const long = { ...project, id: 'p-2', at: later, now: '가'.repeat(400), next: { ...project.next!, text: '나'.repeat(400) } };
    const built = buildStatus({ ...status, projects: [{ ...project, now: ' ' }, long] });
    expect(problems(parseStatus(built))).toEqual([]);
    expect(built.projects!.map((p) => p.id)).toEqual(['p-2', 'p-1']);
    expect(built.projects![1]!.now).toBeNull();
    expect('projects' in buildStatus(status)).toBe(false);
  });

  test('다음 할 일은 가장 오래 기다린 것이고 나머지는 수로 알린다', () => {
    const turn = status.turns[0]!;
    expect(nextTurn([])).toBeNull();
    expect(nextTurn([turn])).toEqual({ text: '설계 확인', href: '/agent?s=3', mine: true });
    const newer = { ...turn, id: 'x', ask: '병합 확인', at: '2026-12-23T09:00:00.000Z' };
    expect(nextTurn([newer, turn])!.text).toBe('설계 확인 외 1건');
    expect(latest(new Date(at), null, undefined, new Date('2026-12-24T00:00:00.000Z'))).toBe('2026-12-24T00:00:00.000Z');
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

describe('검색', () => {
  const doc = (id: string, title: string, texts: SearchDoc['texts'] = [], over: Partial<SearchDoc> = {}): SearchDoc => ({
    id,
    kind: '이슈',
    title,
    place: 'acme/shop',
    href: `/agent#s=${id}`,
    at: new Date(at),
    texts,
    ...over,
  });
  const ids = (q: string, docs: readonly SearchDoc[]): string[] => buildSearch(q, docs).hits.map((h) => h.id);

  test('검색어는 빈칸으로 나누고, 두 글자가 안 되면 찾지 않는다', () => {
    expect(searchTerms('  Login  버튼 login ')).toEqual(['login', '버튼']);
    expect(searchTerms(' 값 ')).toEqual([]);
    expect(buildSearch('', [doc('1', '로그인')])).toEqual({ contract: CONTRACT_VERSION, hits: [], total: 0 });
  });

  test('모든 낱말이 제목, 자리, 본문 어딘가에 있어야 하고 대소문자와 풀어 쓴 한글을 가리지 않는다', () => {
    const docs = [doc('1', 'Login 버튼'), doc('2', '결제', ['본문에 LOGIN']), doc('3', '로그인 자료'.normalize('NFD'))];
    expect(ids('login', docs)).toEqual(['1', '2']);
    expect(ids('shop 결제', docs)).toEqual(['2']);
    expect(ids('login 없음', docs)).toEqual([]);
    expect(ids('로그인', docs)).toEqual(['3']);
  });

  test('제목에서 찾은 것이 먼저, 그 안에서는 새것부터', () => {
    const later = { at: new Date('2026-12-24T00:00:00.000Z') };
    const docs = [doc('old', '배치 크기'), doc('body', '다른 것', ['배치'], later), doc('new', '배치 실험', [], later)];
    expect(ids('배치', docs)).toEqual(['new', 'old', 'body']);
  });

  test('미리 보기는 찾은 자리의 앞뒤 한 줄이고 마크다운 표시를 뺀다', () => {
    const long = `# 제목\n- 앞 ${'가'.repeat(200)}\n- **배치** 크기는 \`32\` ${'나'.repeat(300)}`;
    const [hit] = buildSearch('배치', [doc('1', '설계', [null, '관계없는 글', long])]).hits;
    expect(hit!.snippet).toMatch(/^…가+ 배치 크기는 32 나+…$|^…가+ - 배치 크기는 32 나+…$/);
    expect(hit!.snippet!.length).toBeLessThanOrEqual(SNIPPET_MAX);
    expect(buildSearch('설계', [doc('1', '설계', ['다른 글'])]).hits[0]!.snippet).toBeNull();
  });

  test('많이 찾아도 약속을 지키고 모두의 수를 알려 준다', () => {
    const many = Array.from({ length: HITS_MAX + 5 }, (_, i) => doc(String(i), `배치 ${'x'.repeat(400)}`));
    const found = buildSearch('배치', many);
    expect([found.hits.length, found.total]).toEqual([HITS_MAX, HITS_MAX + 5]);
    expect(parseSearch(found).ok).toBe(true);
    expect(parseSearch({ ...found, hits: [{ ...found.hits[0], href: '//evil.example' }] })).toEqual({
      ok: false,
      problems: ['hits[0].href: `/` 로 시작하는 경로여야 합니다'],
    });
  });
});

describe('보내기', () => {
  const data = { kind: 'issue', title: ' 제목 ', body: '내용', place: 'acme/shop', from: '연구 「캐시」' };

  test('받은 내용을 다듬고, 꼴이 다르면 이유를 준다', () => {
    expect(parseTransfer(JSON.stringify(data))).toEqual({ ...data, title: '제목' } as Transfer);
    expect(parseTransfer(JSON.stringify({ ...data, place: undefined }))).toMatchObject({ place: null });
    for (const bad of ['', 'null', '[]', JSON.stringify({ ...data, kind: 'mail' }), JSON.stringify({ ...data, place: 3 })]) {
      expect(parseTransfer(bad)).toBe('보낸 내용을 읽지 못했습니다.');
    }
    expect(parseTransfer(JSON.stringify({ ...data, title: '  ' }))).toContain('제목은');
    expect(parseTransfer(JSON.stringify({ ...data, body: 'x'.repeat(TRANSFER_BODY_MAX + 1) }))).toContain('내용은');
  });

  test('받을 자리는 이름의 목록이거나 없다', () => {
    expect(parseReceive({ places: null, blocked: null }).ok).toBe(true);
    expect(parseReceive({ places: ['acme/shop'], blocked: null }).ok).toBe(true);
    expect(parseReceive({ places: [3], blocked: null }).ok).toBe(false);
    expect(parseReceive({ blocked: null }).ok).toBe(false);
  });
});

test('스킬과 MCP 의 목록: 이름의 꼴과 겹침을 본다', () => {
  const item = { id: 'regression-test', description: null, enabled: true };
  const catalog = { contract: CONTRACT_VERSION, skills: [item], mcp: [] };
  expect(parseHarness(catalog)).toEqual({ ok: true, value: catalog });
  expect(parseHarness({ ...catalog, skills: [item, item] }).ok).toBe(false);
  expect(parseHarness({ ...catalog, mcp: [{ ...item, id: '../x' }] }).ok).toBe(false);
  expect(parseHarness(null).ok).toBe(false);
});
