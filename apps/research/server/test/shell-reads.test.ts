import { expect, test } from 'bun:test';

import { cleanShellReadPaths, sandboxAllowRead, SHELL_HOME_READS } from '../src/jobs/shell-reads.ts';

const HOME = '/Users/kim';
const clean = (paths: readonly string[]) => cleanShellReadPaths(paths, HOME);

test('셸 읽기 경로: ~/ 꼴로 다듬는다(홈 아래 절대 경로, 끝의 /, 빈 줄, 겹침)', () => {
  expect(clean(['~/datasets', ' /Users/kim/models/ ', '', '~/datasets/'])).toEqual(['~/datasets', '~/models']);
  expect(clean([])).toEqual([]);
});

test('셸 읽기 경로: 홈 밖, 홈 자체, ., .., glob 은 받지 않는다', () => {
  expect(() => clean(['/opt/data'])).toThrow('홈 아래 경로만');
  expect(() => clean(['/Users/kimchi/x'])).toThrow('홈 아래 경로만');
  expect(() => clean(['relative/x'])).toThrow('홈 아래 경로만');
  for (const bad of ['~', '~/', '/Users/kim', '~/a/../.ssh', '~/./a', '~/a//b', '~/data/*', '~/d?ta', '~/{a,b}']) {
    expect(() => clean([bad]), bad).toThrow('쓸 수 없는 경로');
  }
});

test('셸 읽기 경로: 비밀 자리와 같거나, 그 안이거나, 그것을 품으면 받지 않는다(대소문자 무시)', () => {
  for (const bad of [
    '~/.ssh',
    '~/.ssh/keys',
    '~/.SSH',
    '~/.config',
    '~/.cache/huggingface',
    '~/.claude',
    '~/.claude/projects',
    '~/Library',
    '~/.local/share',
    '~/.cargo',
    '/Users/kim/.aws/x',
  ]) {
    expect(() => clean([bad]), bad).toThrow('비밀 자리');
  }
  // 플랫폼 알림 폴더(세 제품의 알림과 토큰)도 받지 않는다
  for (const bad of ['~/.forgestead', '~/.forgestead/run', '/Users/kim/.forgestead/run/dev.json', '~/.FORGESTEAD']) {
    expect(() => clean([bad]), bad).toThrow('비밀 자리(~/.forgestead)');
  }
  // 비밀이 아닌 이웃은 된다
  expect(clean(['~/.cache/huggingface/datasets', '~/.config/matplotlib', '~/.cargo/git'])).toEqual([
    '~/.cache/huggingface/datasets',
    '~/.config/matplotlib',
    '~/.cargo/git',
  ]);
});

test('allowRead 는 프로젝트 폴더, 도구 자리, 프로젝트 설정의 셸 읽기 경로 차례(겹치면 한 번)', () => {
  expect(sandboxAllowRead('/no/such/study', ['~/datasets', '~/.pyenv'])).toEqual(['/no/such/study', ...SHELL_HOME_READS, '~/datasets']);
});

test('allowRead: 비밀 자리 목록이 늘기 전에 저장된 셸 읽기 경로라도 비밀 자리와 겹치면 열지 않는다', () => {
  expect(sandboxAllowRead('/no/such/study', ['~/.forgestead', '~/datasets', '~/.forgestead/run', '~/.SSH'])).toEqual([
    '/no/such/study',
    ...SHELL_HOME_READS,
    '~/datasets',
  ]);
});
