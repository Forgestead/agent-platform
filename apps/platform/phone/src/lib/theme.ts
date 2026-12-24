export type Theme = 'system' | 'light' | 'dark';

export const THEMES: readonly { readonly value: Theme; readonly label: string }[] = [
  { value: 'system', label: '시스템' },
  { value: 'light', label: '라이트' },
  { value: 'dark', label: '다크' },
];
const KEY = 'theme';
/** 주소창과 상태 막대의 색. `styles/theme.css` 의 `--bg` 와 같은 값 */
const BAR = { light: '#f4f5f8', dark: '#101218' };

/** 고른 테마와 기기 설정에서 그릴 테마를 정한다 */
export const resolveTheme = (theme: Theme, deviceDark: boolean): 'light' | 'dark' =>
  theme === 'system' ? (deviceDark ? 'dark' : 'light') : theme;

export function savedTheme(): Theme {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

const device = (): MediaQueryList => window.matchMedia('(prefers-color-scheme: dark)');

function apply(): void {
  const now = resolveTheme(savedTheme(), device().matches);
  document.documentElement.dataset.theme = now;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = BAR[now];
  }
}

export function chooseTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // 저장하지 못하면 기기 설정을 따른다
  }
  apply();
}

/** 앱을 열 때 한 번. 기기 설정이 바뀌면 따라간다 */
export function startTheme(): void {
  apply();
  device().addEventListener('change', apply);
}
