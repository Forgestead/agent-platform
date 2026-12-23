import { describe, expect, test } from 'bun:test';

import { detectRunMode, ENV_RUN_MODE, supervised } from '../src/platform/run-mode.ts';

/** dev `test/config.test.ts` 의 「실행 방식」 묶음을 옮긴 것 + 변수 이름 인자. */
describe('실행 방식', () => {
  test('systemd 는 감시자가 있다', () => {
    const mode = detectRunMode({ DEV_AGENT_RUN_MODE: 'systemd' });
    expect(mode).toBe('systemd');
    expect(supervised(mode)).toBe(true);
  });

  test('기본은 direct, 감시자 없음', () => {
    expect(detectRunMode({})).toBe('direct');
    expect(supervised('direct')).toBe(false);
  });

  test('대소문자와 끝 공백(CRLF)을 알아본다', () => {
    expect(detectRunMode({ DEV_AGENT_RUN_MODE: 'SYSTEMD' })).toBe('systemd');
    expect(detectRunMode({ DEV_AGENT_RUN_MODE: 'systemd\r' })).toBe('systemd');
    expect(detectRunMode({ DEV_AGENT_RUN_MODE: ' systemd ' })).toBe('systemd');
  });

  test('없어진 실행 방식 변수와 모르는 값은 direct', () => {
    expect(detectRunMode({ DEV_AGENT_LAUNCHER: '1' })).toBe('direct');
    expect(detectRunMode({ DEV_AGENT_SUPERVISED: '1' })).toBe('direct');
    expect(detectRunMode({ DEV_AGENT_RUN_MODE: 'whatever' })).toBe('direct');
  });

  test('통합 틀이 띄우면 플랫폼의 키와 상관없이 shell, 감시자가 있다', () => {
    const mode = detectRunMode({ FORGESTEAD_RUN_MODE: 'shell' }, 'VIDEO_AGENT_RUN_MODE');
    expect(mode).toBe('shell');
    expect(supervised(mode)).toBe(true);
    expect(detectRunMode({ FORGESTEAD_RUN_MODE: 'other' })).toBe('direct');
  });

  test('변수 이름을 주면 그 이름을 본다(기본은 dev 의 이름)', () => {
    expect(ENV_RUN_MODE).toBe('DEV_AGENT_RUN_MODE');
    expect(detectRunMode({ RESEARCH_AGENT_RUN_MODE: 'systemd' }, 'RESEARCH_AGENT_RUN_MODE')).toBe('systemd');
    expect(detectRunMode({ DEV_AGENT_RUN_MODE: 'systemd' }, 'RESEARCH_AGENT_RUN_MODE')).toBe('direct');
  });
});
