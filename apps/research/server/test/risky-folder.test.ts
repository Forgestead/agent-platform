import { homedir } from 'node:os';
import { dirname } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { riskyFolderReason } from '../src/project/risky-folder.ts';
import { type Fixture, fixture } from './support/fixture.ts';

let f: Fixture;
beforeEach(() => {
  f = fixture();
});
afterEach(() => f.cleanup());

const HOME = '/Users/kim';

test('맨 위, 홈 전체와 그것을 품은 폴더, 시스템 폴더, 홈의 설정 폴더는 위험한 폴더다', () => {
  const posix = (path: string) => riskyFolderReason(path, { home: HOME, windows: false });
  expect(posix('/')).toContain('맨 위');
  expect(posix(HOME)).toContain('홈 폴더 전체');
  expect(posix('/Users')).toContain('홈 폴더를 품은');
  for (const system of [
    '/usr',
    '/usr/local/lib',
    '/etc',
    '/System/Library',
    '/bin',
    '/Library/Preferences',
    '/Applications',
    '/private/etc',
  ]) {
    expect(posix(system), system).toContain('시스템 폴더');
  }
  for (const shared of ['/var', '/private', '/tmp', '/opt', '/Volumes', '/home', '/private/var']) {
    expect(posix(shared), shared).not.toBeNull();
  }
  for (const config of [`${HOME}/.ssh`, `${HOME}/.claude/projects`, `${HOME}/Library`, `${HOME}/Library/Keychains`]) {
    expect(posix(config), config).toContain('설정');
  }
  for (const ok of [
    `${HOME}/research/vit`,
    `${HOME}/Documents/thesis`,
    '/private/var/folders/x/T/study',
    '/tmp/study',
    '/opt/data/study',
    '/Volumes/disk/study',
  ]) {
    expect(posix(ok), ok).toBeNull();
  }
  // macOS 의 iCloud Drive, Dropbox 같은 동기화 폴더는 Library 아래에 있다: 그 안의 연구 폴더는 된다(동기화 폴더 통째는 안 된다)
  for (const synced of [`${HOME}/Library/Mobile Documents/com~apple~CloudDocs/thesis`, `${HOME}/Library/CloudStorage/Dropbox/research`]) {
    expect(posix(synced), synced).toBeNull();
  }
  for (const whole of [`${HOME}/Library/Mobile Documents`, `${HOME}/Library/CloudStorage`, `${HOME}/Library/CloudStorage/Dropbox`]) {
    expect(posix(whole), whole).not.toBeNull();
  }
});

test('홈이 시스템 폴더 자리(/root)에 있어도 홈 아래 연구 폴더는 된다', () => {
  const root = (path: string) => riskyFolderReason(path, { home: '/root', windows: false });
  expect(root('/root/연구')).toBeNull();
  expect(root('/root/research/vit')).toBeNull();
  expect(root('/root')).toContain('홈 폴더 전체');
  expect(root('/root/.ssh')).toContain('설정');
  // 다른 사람의 홈(/root 가 내 홈이 아닐 때)은 여전히 시스템 폴더
  expect(riskyFolderReason('/root/연구', { home: HOME, windows: false })).toContain('시스템 폴더');
});

test('홈이 파일 시스템 맨 위(/, C:\\)면 「홈 아래는 허용」 지름길을 쓰지 않는다', () => {
  const posix = (path: string) => riskyFolderReason(path, { home: '/', windows: false });
  expect(posix('/etc')).toContain('시스템 폴더');
  expect(posix('/usr/local/x')).toContain('시스템 폴더');
  expect(posix('/Users')).not.toBeNull();
  expect(posix('/tmp')).not.toBeNull();
  expect(posix('/')).toContain('맨 위');
  expect(posix('/srv/research/vit')).toBeNull();
  const win = (path: string) => riskyFolderReason(path, { home: 'C:\\', windows: true });
  expect(win('C:\\Windows\\System32')).toContain('시스템 폴더');
  expect(win('C:\\Program Files\\Tool')).toContain('시스템 폴더');
  expect(win('C:\\research')).toBeNull();
});

test('Windows: 드라이브 맨 위, 홈, Windows 와 Program Files 는 위험한 폴더다', () => {
  const win = (path: string) => riskyFolderReason(path, { home: 'C:\\Users\\kim', windows: true });
  expect(win('C:\\')).toContain('맨 위');
  expect(win('D:\\')).toContain('맨 위');
  expect(win('C:\\Users\\kim')).toContain('홈 폴더 전체');
  expect(win('c:\\users')).toContain('홈 폴더를 품은');
  expect(win('C:\\Windows\\System32')).toContain('시스템 폴더');
  expect(win('C:\\Program Files (x86)\\Tool')).toContain('시스템 폴더');
  expect(win('C:\\Users\\kim\\AppData\\Roaming')).toContain('설정');
  expect(win('C:\\Users\\kim\\research')).toBeNull();
});

test('등록: 파일 시스템 맨 위와 홈 폴더 전체는 거부한다', () => {
  expect(() => f.projects.register('/')).toThrow('맨 위');
  expect(() => f.projects.register(homedir())).toThrow('홈 폴더 전체');
  expect(() => f.projects.register(dirname(homedir()))).toThrow('홈 폴더를 품은');
  expect(() => f.projects.register('~')).toThrow('홈 폴더 전체');
});
