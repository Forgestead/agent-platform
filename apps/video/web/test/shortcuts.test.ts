import { describe, expect, test } from 'bun:test';

import { altShortcutKey, isEditable, type ShortcutEvent } from '../src/shell/shortcuts.ts';

/** 화면 없이 쓰는 가짜 초점 대상. */
const OUTSIDE = { tagName: 'BODY' } as unknown as EventTarget;
const TEXTAREA = { tagName: 'TEXTAREA' } as unknown as EventTarget;
const INPUT = { tagName: 'INPUT', type: 'text' } as unknown as EventTarget;

function alt(key: string, code: string, target: EventTarget = OUTSIDE, more: Partial<ShortcutEvent> = {}): ShortcutEvent {
  return { key, code, altKey: true, ctrlKey: false, metaKey: false, isComposing: false, target, ...more };
}

describe('Alt 단축키 판별(dev, research, video 공통 규칙)', () => {
  test('macOS US: Option+1 은 ¡ 를 내도 입력 칸 밖에서는 1, textarea 안에서는 글자 입력이 우선', () => {
    expect(altShortcutKey(alt('¡', 'Digit1'))).toBe('1');
    expect(altShortcutKey(alt('¡', 'Digit1', TEXTAREA))).toBeNull();
  });

  test('macOS 독일어: 입력 칸 안의 Option+5([), Option+L(@)은 글자로 친다', () => {
    expect(altShortcutKey(alt('[', 'Digit5', TEXTAREA))).toBeNull();
    expect(altShortcutKey(alt('@', 'KeyL', INPUT))).toBeNull();
  });

  test('macOS Dead 글쇠(Option+N): 입력 칸 안에서는 아니고, 밖에서는 n', () => {
    expect(altShortcutKey(alt('Dead', 'KeyN', INPUT))).toBeNull();
    expect(altShortcutKey(alt('Dead', 'KeyN'))).toBe('n');
  });

  test('Windows: Alt+1 은 textarea 안에서도 1', () => {
    expect(altShortcutKey(alt('1', 'Digit1', TEXTAREA))).toBe('1');
  });

  test('Dvorak: 글쇠에 적힌 글자를 따른다(T 글쇠는 KeyK 자리)', () => {
    expect(altShortcutKey(alt('t', 'KeyK'))).toBe('t');
  });

  test('AZERTY: 숫자 줄이 & 를 내도 입력 칸 밖에서는 1', () => {
    expect(altShortcutKey(alt('&', 'Digit1'))).toBe('1');
  });

  test('한글 조합 중, Ctrl+Alt(AltGr), Meta, Alt 없음은 단축키가 아니다', () => {
    expect(altShortcutKey(alt('j', 'KeyJ', OUTSIDE, { isComposing: true }))).toBeNull();
    expect(altShortcutKey(alt('@', 'KeyQ', OUTSIDE, { ctrlKey: true }))).toBeNull();
    expect(altShortcutKey(alt('j', 'KeyJ', OUTSIDE, { metaKey: true }))).toBeNull();
    expect(altShortcutKey(alt('j', 'KeyJ', OUTSIDE, { altKey: false }))).toBeNull();
  });

  test('숫자 패드는 단축키가 아니다(Windows 의 Alt+숫자 패드는 글자 코드 입력)', () => {
    expect(altShortcutKey(alt('1', 'Numpad1'))).toBeNull();
    expect(altShortcutKey(alt('1', 'Numpad1', TEXTAREA))).toBeNull();
  });

  test('영문, 숫자 글쇠가 아니면 단축키가 아니다', () => {
    expect(altShortcutKey(alt('Enter', 'Enter'))).toBeNull();
    expect(altShortcutKey(alt('ArrowLeft', 'ArrowLeft'))).toBeNull();
  });

  test('글자가 영문이면 대문자(Shift)도 같은 글쇠', () => {
    expect(altShortcutKey(alt('J', 'KeyJ'))).toBe('j');
  });
});

describe('입력 칸 판별', () => {
  test('텍스트 계열 input, textarea, select, contenteditable 은 입력 칸', () => {
    expect(isEditable(TEXTAREA)).toBe(true);
    expect(isEditable(INPUT)).toBe(true);
    expect(isEditable({ tagName: 'INPUT', type: 'search' } as unknown as EventTarget)).toBe(true);
    expect(isEditable({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isEditable({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
  });

  test('단추, 체크 상자, 일반 요소, 대상 없음은 입력 칸이 아니다', () => {
    expect(isEditable({ tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget)).toBe(false);
    expect(isEditable({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isEditable(OUTSIDE)).toBe(false);
    expect(isEditable(null)).toBe(false);
  });

  test('macOS 체크 상자에 초점이 있으면 Option+J 는 단축키다', () => {
    expect(altShortcutKey(alt('∆', 'KeyJ', { tagName: 'INPUT', type: 'checkbox' } as unknown as EventTarget))).toBe('j');
  });
});
