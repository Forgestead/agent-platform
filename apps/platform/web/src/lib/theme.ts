/**
 * 테마는 틀과 플랫폼이 하나로 쓴다. 플랫폼은 저마다 자기 저장 키를 읽으므로(혼자 띄울 때도 있다) 어느 화면에서 바꾸든
 * 모든 키에 적는다. 다음에 여는 화면은 자기 키를 읽어 같은 테마로 뜬다.
 */
const KEYS = ['forgestead-theme', 'mb-theme', 'ra-theme', 'va-theme'];

export type Theme = 'light' | 'dark';

export const current = (): Theme => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

export function setTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
}

/** 이 문서의 테마가 바뀔 때마다(플랫폼의 단축키로 바꿔도) 모든 키에 적는다. */
export function shareTheme(): void {
  new MutationObserver(() => {
    try {
      KEYS.forEach((k) => localStorage.setItem(k, current()));
    } catch {
      // 저장소를 쓸 수 없으면 이 문서에서만 바뀐다
    }
  }).observe(document.documentElement, { attributeFilter: ['data-theme'] });
}
