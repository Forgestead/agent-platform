import type { ShortcutEvent } from '@forgestead/ui/shortcuts.ts';
import { describe, expect, test } from 'bun:test';

import { shellShortcut } from '../src/shell/shortcuts.ts';

/** 초점 자리(DOM 없이 요소의 모양만) */
const BODY = { tagName: 'BODY', isContentEditable: false } as unknown as EventTarget;
const TEXTAREA = { tagName: 'TEXTAREA', isContentEditable: false } as unknown as EventTarget;
const INPUT = { tagName: 'INPUT', type: 'text', isContentEditable: false } as unknown as EventTarget;

/** Alt 를 누른 키 입력 하나. 기본은 입력 칸 밖(body) */
function press(key: string, code: string, more: Partial<ShortcutEvent> = {}): ShortcutEvent {
  return { key, code, altKey: true, ctrlKey: false, metaKey: false, isComposing: false, target: BODY, ...more };
}

const screenOf = (key: string, code: string, more: Partial<ShortcutEvent> = {}) => {
  const s = shellShortcut(press(key, code, more));
  return s?.kind === 'screen' ? s.screen.id : (s?.kind ?? null);
};

describe('셸 단축키', () => {
  test('Alt+1~5 는 탭(Windows·Linux 꼴: key 가 숫자)', () => {
    expect(['1', '2', '3', '4', '5'].map((d) => screenOf(d, `Digit${d}`))).toEqual(['home', 'agent', 'research', 'workspace', 'settings']);
    expect(screenOf('6', 'Digit6')).toBeNull();
    expect(screenOf('0', 'Digit0')).toBeNull();
  });

  test('macOS 의 Option+숫자·T·N·M 은 입력 칸 밖에서 탭·테마·알림함·플랫폼 관리', () => {
    expect(screenOf('¡', 'Digit1')).toBe('home');
    expect(screenOf('™', 'Digit2')).toBe('agent');
    expect(screenOf('∞', 'Digit5')).toBe('settings');
    expect(screenOf('†', 'KeyT')).toBe('theme');
    expect(screenOf('Dead', 'KeyN')).toBe('notices');
    expect(screenOf('µ', 'KeyM')).toBe('maintain');
  });

  test('macOS 의 Option+T 를 textarea 안에서 누르면 테마가 아니라 글자(†)', () => {
    expect(shellShortcut(press('†', 'KeyT', { target: TEXTAREA }))).toBeNull();
  });

  test('Dvorak 의 Alt+B(KeyN 자리)는 알림함이 아니다(작업 공간 Alt+B 와 겹치지 않는다)', () => {
    expect(shellShortcut(press('b', 'KeyN'))).toBeNull();
    expect(screenOf('n', 'KeyL')).toBe('notices'); // Dvorak 의 N 글쇠
  });

  test('AZERTY 의 Alt+M(Semicolon 자리)은 플랫폼 관리, Alt+&(Digit1)는 홈', () => {
    expect(screenOf('m', 'Semicolon')).toBe('maintain');
    expect(screenOf('&', 'Digit1')).toBe('home');
  });

  test('숫자 패드는 예전(key 로 보던 때)과 달리 탭을 고르지 않는다 — Windows 의 Alt+숫자 패드는 글자 코드 입력', () => {
    expect(shellShortcut(press('1', 'Numpad1'))).toBeNull();
  });

  test('Alt+B 처럼 셸 단축키가 아닌 글자는 null(화면이 듣는다)', () => {
    expect(shellShortcut(press('b', 'KeyB'))).toBeNull();
    expect(shellShortcut(press('p', 'KeyP'))).toBeNull();
  });
});
