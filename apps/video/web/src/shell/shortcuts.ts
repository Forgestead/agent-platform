/**
 * Alt 단축키 판별(dev, research, video 공통 규칙). 순수 함수라 화면 없이 시험한다(`test/shortcuts.test.ts`).
 *
 * - 글쇠가 낸 글자가 ASCII 영문, 숫자면 그것을 쓴다: 자판 배열을 따른다(Windows, Linux 의 Alt, Dvorak, AZERTY 글자).
 * - 아니면 자판 위치(`e.code`)를 쓴다: macOS 의 Option 은 `¡`, `†`, Dead 같은 글자를 내고, AZERTY 숫자 줄은 `&`, `é` 를 낸다.
 * - 위치로 찾았는데 그 글쇠가 글자를 치는 중이고 초점이 입력 칸이면 단축키가 아니다(글자 입력을 막지 않는다).
 *   그래서 macOS 는 입력 칸 밖에서만 Option+글쇠가 먹고, Windows, Linux 는 어디서나 Alt+글쇠가 먹는다.
 * - Ctrl+Alt(AltGr), Meta, 한글 조합 중, 숫자 패드(Windows 의 Alt 글자 코드 입력)는 단축키가 아니다.
 */
export type ShortcutEvent = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'isComposing' | 'target'>;

/** Alt 단축키의 논리 글쇠('1'…'9', 'a'…'z'), 아니면 null. 단축키를 실제로 실행할 때만 preventDefault 한다. */
export function altShortcutKey(e: ShortcutEvent): string | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.isComposing) {
    return null;
  }
  // Windows 의 Alt+숫자 패드는 글자 코드 입력이다(Alt+164 -> ñ)
  if (e.code.startsWith('Numpad')) {
    return null;
  }
  if (/^[a-z0-9]$/i.test(e.key)) {
    return e.key.toLowerCase();
  }
  const m = /^(?:Digit(\d)|Key([A-Z]))$/.exec(e.code);
  if (m === null) {
    return null;
  }
  if ((e.key.length === 1 || e.key === 'Dead') && isEditable(e.target)) {
    return null;
  }
  return (m[1] ?? m[2]!).toLowerCase();
}

/** 글자를 치지 않는 `<input>` 종류. 나머지(text, search, email, number 등)는 입력 칸이다. */
const NON_TEXT_INPUTS: ReadonlySet<string> = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** 텍스트 계열 `<input>`, `<textarea>`, `<select>`, contenteditable(조상 포함)이면 입력 칸이다. */
export function isEditable(target: EventTarget | null): boolean {
  if (target === null || typeof target !== 'object') {
    return false;
  }
  const el = target as { readonly tagName?: unknown; readonly type?: unknown; readonly isContentEditable?: unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (tag === 'INPUT') {
    return !NON_TEXT_INPUTS.has(typeof el.type === 'string' ? el.type.toLowerCase() : 'text');
  }
  // 브라우저의 isContentEditable 은 contenteditable 조상에서 물려받은 것까지 참이다
  return el.isContentEditable === true;
}
