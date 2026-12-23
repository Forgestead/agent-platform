import type { PlatformStatus } from '@forgestead/agent-core/api/peers.ts';
import { describe, expect, test } from 'bun:test';

import {
  DISCOVERY_OFF_NOTE,
  DISCOVERY_OFF_TEXT,
  isLocalPage,
  isPlatformsResponse,
  isThisPc,
  LOAD_ERROR,
  OFF_TEXT,
  type PageAddress,
  pageAddress,
  REMOTE_NOTE,
  switchHref,
  switchView,
} from '../src/platform-switch.ts';

const dev: PlatformStatus = {
  id: 'dev',
  name: 'Dev Agent',
  label: '개발',
  current: false,
  running: true,
  url: 'http://127.0.0.1:8777/',
  port: 8777,
  version: '3.8.0',
};
const research: PlatformStatus = {
  id: 'research',
  name: 'Research Agent',
  label: '연구',
  current: false,
  running: false,
  url: null,
  port: null,
  version: null,
};
const video: PlatformStatus = {
  id: 'video',
  name: 'Video Agent',
  label: '영상',
  current: true,
  running: true,
  url: 'http://127.0.0.1:8790/',
  port: 8790,
  version: '0.5.0',
};
const list = [dev, research, video];
/** 화면을 연 주소. 포트는 지금 제품(video)의 포트가 기본이다. */
const at = (hostname: string, port = 8790): PageAddress => ({ hostname, port });

describe('플랫폼 전환 메뉴', () => {
  test('목록을 못 받아도 「지금」 줄은 이 화면의 플랫폼이다', () => {
    for (const self of ['dev', 'research', 'video'] as const) {
      const v = switchView(self, { kind: 'loading' }, at('127.0.0.1'));
      expect(v.rows.filter((r) => r.kind === 'current').map((r) => r.id)).toEqual([self]);
    }
  });

  test('127.0.0.1 로 열면: 지금 줄은 고를 수 없고, 떠 있는 제품은 응답의 주소로, 꺼진 제품은 비활성', () => {
    const v = switchView('video', { kind: 'ok', platforms: list }, at('127.0.0.1'));
    expect(v.notes).toEqual([]);
    expect(v.retry).toBe(false);
    expect(v.rows).toEqual([
      { id: 'dev', name: 'Dev Agent', label: '개발', kind: 'go', href: 'http://127.0.0.1:8777/', dot: 'on', status: '떠 있음 · v3.8.0' },
      { id: 'research', name: 'Research Agent', label: '연구', kind: 'off', href: null, dot: 'off', status: OFF_TEXT },
      { id: 'video', name: 'Video Agent', label: '영상', kind: 'current', href: null, dot: 'on', status: '떠 있음 · v0.5.0' },
    ]);
  });

  test('localhost 로 열면 같은 이름으로 옮겨 간다', () => {
    expect(switchView('video', { kind: 'ok', platforms: list }, at('localhost')).rows[0]).toMatchObject({
      kind: 'go',
      href: 'http://localhost:8777/',
    });
  });

  test('이 PC 밖의 주소(허용 호스트, 터널)로 열면 다른 제품을 모두 비활성으로 두고 안내한다', () => {
    for (const host of ['devbox.tailnet.ts.net', '192.168.0.10', '[::1]']) {
      const v = switchView('video', { kind: 'ok', platforms: list }, at(host));
      expect(v.notes).toEqual([{ cls: 'warn', text: REMOTE_NOTE }]);
      expect(v.rows.map((r) => [r.id, r.kind, r.href])).toEqual([
        ['dev', 'blocked', null],
        ['research', 'off', null],
        ['video', 'current', null],
      ]);
      // 떠 있는 것은 그대로 보인다(버전도). 옮겨 가지만 못한다
      expect(v.rows[0]!.status).toBe('떠 있음 · v3.8.0');
    }
  });

  test('localhost, 127.0.0.1 이어도 화면을 연 포트가 지금 제품의 포트와 다르면(SSH 포트 포워딩, 화면 개발 서버) 막고 안내한다', () => {
    for (const host of ['localhost', '127.0.0.1']) {
      for (const port of [18790, 5190]) {
        const v = switchView('video', { kind: 'ok', platforms: list }, at(host, port));
        expect(v.notes).toEqual([{ cls: 'warn', text: REMOTE_NOTE }]);
        expect(v.rows.map((r) => [r.id, r.kind, r.href])).toEqual([
          ['dev', 'blocked', null],
          ['research', 'off', null],
          ['video', 'current', null],
        ]);
      }
    }
  });

  test('목록을 받기 전과 못 받았을 때는 호스트 이름만 본다(포트가 달라도 원격 안내 없음)', () => {
    expect(switchView('video', { kind: 'loading' }, at('localhost', 18790)).notes).toEqual([]);
    expect(switchView('video', { kind: 'error' }, at('localhost', 18790)).notes).toEqual([{ cls: 'err', text: LOAD_ERROR }]);
  });

  test('부르는 동안: 표의 세 줄, 지금 줄 말고는 확인 중', () => {
    const v = switchView('video', { kind: 'loading' }, at('127.0.0.1'));
    expect(v.notes).toEqual([]);
    expect(v.rows.map((r) => [r.id, r.kind, r.status])).toEqual([
      ['dev', 'checking', '확인 중…'],
      ['research', 'checking', '확인 중…'],
      ['video', 'current', '떠 있음'],
    ]);
    expect(v.rows.every((r) => r.href === null)).toBe(true);
  });

  test('못 불렀으면: 다른 제품은 비활성, 안내와 다시 시도', () => {
    const v = switchView('video', { kind: 'error' }, at('127.0.0.1'));
    expect(v.notes).toEqual([{ cls: 'err', text: LOAD_ERROR }]);
    expect(v.retry).toBe(true);
    expect(v.rows.map((r) => [r.id, r.kind, r.href])).toEqual([
      ['dev', 'unknown', null],
      ['research', 'unknown', null],
      ['video', 'current', null],
    ]);
  });

  test('이 PC 밖에서 열었고 못 불렀으면 안내 둘', () => {
    expect(switchView('video', { kind: 'error' }, at('devbox')).notes.map((n) => n.cls)).toEqual(['warn', 'err']);
  });

  test('버전이 없으면 「떠 있음」만', () => {
    const v = switchView('video', { kind: 'ok', platforms: [{ ...dev, version: null }, research, video] }, at('127.0.0.1'));
    expect(v.rows[0]!.status).toBe('떠 있음');
  });

  test('문구는 세 제품이 같다', () => {
    expect(REMOTE_NOTE).toBe('이 PC(127.0.0.1)에서 열었을 때만 다른 플랫폼으로 옮겨 갈 수 있습니다');
    expect(LOAD_ERROR).toBe('플랫폼 목록을 불러오지 못했습니다');
    expect(OFF_TEXT).toBe('꺼짐 · 실행하면 여기서 옮겨 갈 수 있습니다');
    expect(DISCOVERY_OFF_NOTE).toBe('다른 플랫폼 찾기를 꺼 두었습니다(FORGESTEAD_PEERS=off)');
    expect(DISCOVERY_OFF_TEXT).toBe('찾지 않음 · 상태를 알 수 없음');
  });
});

describe('찾기를 꺼 둔 인스턴스(discovery: false)', () => {
  const offList = [{ ...dev, running: false, url: null, port: null, version: null }, research, video];

  test('안내 한 줄을 보이고, 다른 줄은 「꺼짐 · 실행하면 옮겨 갈 수 있다」가 아니라 「찾지 않음」으로 비활성', () => {
    const v = switchView('video', { kind: 'ok', platforms: offList, discovery: false }, at('127.0.0.1'));
    expect(v.notes).toEqual([{ cls: 'warn', text: DISCOVERY_OFF_NOTE }]);
    expect(v.retry).toBe(false);
    expect(v.rows).toEqual([
      { id: 'dev', name: 'Dev Agent', label: '개발', kind: 'unknown', href: null, dot: 'off', status: DISCOVERY_OFF_TEXT },
      { id: 'research', name: 'Research Agent', label: '연구', kind: 'unknown', href: null, dot: 'off', status: DISCOVERY_OFF_TEXT },
      { id: 'video', name: 'Video Agent', label: '영상', kind: 'current', href: null, dot: 'on', status: '떠 있음 · v0.5.0' },
    ]);
    expect(v.rows.some((r) => r.status === OFF_TEXT)).toBe(false);
  });

  test('응답에 떠 있는 줄이 섞여 와도 옮겨 가지 않는다(찾지 않은 것으로 본다)', () => {
    const v = switchView('video', { kind: 'ok', platforms: list, discovery: false }, at('127.0.0.1'));
    expect(v.rows.map((r) => [r.id, r.kind, r.href, r.status])).toEqual([
      ['dev', 'unknown', null, DISCOVERY_OFF_TEXT],
      ['research', 'unknown', null, DISCOVERY_OFF_TEXT],
      ['video', 'current', null, '떠 있음 · v0.5.0'],
    ]);
  });

  test('이 PC 밖에서 열었으면 안내 둘(이 PC 밖, 찾기 꺼짐)', () => {
    expect(switchView('video', { kind: 'ok', platforms: offList, discovery: false }, at('devbox')).notes).toEqual([
      { cls: 'warn', text: REMOTE_NOTE },
      { cls: 'warn', text: DISCOVERY_OFF_NOTE },
    ]);
  });

  test('discovery 가 true 이거나 없으면(0.1.2 서버) 켜진 것으로 본다. false 일 때만 꺼짐이다', () => {
    const before = switchView('video', { kind: 'ok', platforms: list }, at('127.0.0.1'));
    expect(switchView('video', { kind: 'ok', platforms: list, discovery: true }, at('127.0.0.1'))).toEqual(before);
    expect(before.notes).toEqual([]);
    expect(before.rows.map((r) => r.kind)).toEqual(['go', 'off', 'current']);
  });
});

describe('옮겨 갈 주소', () => {
  test('지금 제품과 꺼진 제품은 주소가 없다', () => {
    expect(switchHref(video, '127.0.0.1')).toBeNull();
    expect(switchHref(research, '127.0.0.1')).toBeNull();
  });

  test('응답의 주소가 127.0.0.1 의 그 포트가 아니면 옮기지 않는다', () => {
    for (const url of ['http://127.0.0.1:9999/', 'http://evil.example:8777/', 'http://127.0.0.1:8777/x', 'javascript:alert(1)', null]) {
      expect(switchHref({ ...dev, url }, '127.0.0.1'), String(url)).toBeNull();
    }
    for (const port of [0, 70000, 8777.5]) {
      expect(switchHref({ ...dev, port }, 'localhost'), String(port)).toBeNull();
    }
  });

  test('이 PC 의 주소인지', () => {
    expect(isThisPc('127.0.0.1')).toBe(true);
    expect(isThisPc('localhost')).toBe(true);
    expect(isThisPc('127.0.0.2')).toBe(false);
    expect(isThisPc('devbox')).toBe(false);
  });

  test('이 PC 에서 연 화면인지: 호스트 이름과, 받은 목록이 있으면 지금 제품의 포트', () => {
    expect(isLocalPage(at('localhost'), null)).toBe(true);
    expect(isLocalPage(at('devbox'), null)).toBe(false);
    expect(isLocalPage(at('localhost'), list)).toBe(true);
    expect(isLocalPage(at('localhost', 18790), list)).toBe(false);
    expect(isLocalPage(at('devbox'), list)).toBe(false);
    // 지금 줄이 없거나 포트가 없는 응답은 확인할 수 없다
    expect(isLocalPage(at('127.0.0.1'), [dev, research])).toBe(false);
    expect(isLocalPage(at('127.0.0.1'), [dev, research, { ...video, port: null }])).toBe(false);
    // 기본 포트(80)로 연 화면도 지금 제품이 80 이면 이 PC 다
    expect(isLocalPage(at('localhost', 80), [dev, research, { ...video, port: 80, url: 'http://127.0.0.1:80/' }])).toBe(true);
  });

  test('화면을 연 포트: 빈 글이면 프로토콜의 기본 포트', () => {
    expect(pageAddress({ hostname: 'localhost', port: '8790', protocol: 'http:' })).toEqual({ hostname: 'localhost', port: 8790 });
    expect(pageAddress({ hostname: 'localhost', port: '', protocol: 'http:' })).toEqual({ hostname: 'localhost', port: 80 });
    expect(pageAddress({ hostname: 'devbox', port: '', protocol: 'https:' })).toEqual({ hostname: 'devbox', port: 443 });
  });
});

describe('응답 모양', () => {
  test('목록 응답만 받는다', () => {
    expect(isPlatformsResponse({ platforms: list })).toBe(true);
    expect(isPlatformsResponse({ platforms: [] })).toBe(true);
    expect(isPlatformsResponse({ ok: false, result: '찾을 수 없습니다.' })).toBe(false);
    expect(isPlatformsResponse(null)).toBe(false);
    expect(isPlatformsResponse({ platforms: [{ ...dev, running: 'yes' }] })).toBe(false);
    expect(isPlatformsResponse({ platforms: [{ ...dev, port: '8777' }] })).toBe(false);
  });

  test('discovery 는 없거나(0.1.2 서버) boolean 이어야 한다', () => {
    expect(isPlatformsResponse({ platforms: list, discovery: true })).toBe(true);
    expect(isPlatformsResponse({ platforms: list, discovery: false })).toBe(true);
    for (const discovery of ['false', 0, null, {}]) {
      expect(isPlatformsResponse({ platforms: list, discovery }), JSON.stringify(discovery)).toBe(false);
    }
  });
});
