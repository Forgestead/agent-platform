import type { Screen } from '@api/screens.ts';
import { altShortcutKey, type ShortcutEvent } from '@forgestead/ui/shortcuts.ts';

import { screenByKey } from './routes.ts';

/** 셸 단축키가 할 일 */
export type ShellShortcut = { readonly kind: 'screen'; readonly screen: Screen } | { readonly kind: 'theme' | 'notices' | 'maintain' };

const LETTERS: Readonly<Record<string, ShellShortcut>> = {
  t: { kind: 'theme' },
  n: { kind: 'notices' },
  m: { kind: 'maintain' },
};

/** Alt+1~5 탭, Alt+T 테마, Alt+N 알림함, Alt+M 플랫폼 관리. 아니면 null. 글쇠는 `altShortcutKey` 로 판별한다. */
export function shellShortcut(e: ShortcutEvent): ShellShortcut | null {
  const k = altShortcutKey(e);
  if (k === null) {
    return null;
  }
  if (/^\d$/.test(k)) {
    const screen = screenByKey(k);
    return screen === null ? null : { kind: 'screen', screen };
  }
  return LETTERS[k] ?? null;
}
