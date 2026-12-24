import type { OverviewView, PlatformOverview } from '@api/overview.ts';

import { levelOf, PLAIN_ICON, STATE_LABEL, usageOf, WINDOW_LABEL } from '../lib/overview.ts';
import { isMac, SEARCH_HREF, searchKeyLabel } from '../lib/search.ts';

/** 왼쪽 메뉴의 한 칸 */
export interface RailItem {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  /** 플랫폼의 포인트 색. 틀의 화면이면 null(무채색으로 그린다). */
  readonly accent: PlatformOverview['accent'];
  readonly href: string;
  readonly current: boolean;
  /** 내 차례 수. 없으면 0. */
  readonly count: number;
  /** 켜져 있지 않은 플랫폼의 상태 */
  readonly state: 'on' | 'off' | 'busy' | 'err';
  readonly title: string;
}

const ICONS = {
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  notices: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4',
  mobile: 'M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2',
  platforms:
    'M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM17 14v6M14 17h6',
  settings:
    'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1v.3a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-2.8-1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0-1.1-2.7H3.2a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5v-.2a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1h.2a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1z',
} as const;

/** 메뉴 아래쪽의 Claude 사용량. 누르면 자세한 값이 있는 홈으로 간다. */
export interface RailUsage {
  /** 5시간 한도(모르면 7일)에서 쓴 비율 */
  readonly percent: number;
  readonly level: '' | 'warn' | 'err';
  readonly title: string;
}

export function railUsage(view: OverviewView | null, now: number): RailUsage | null {
  const usage = view === null ? null : usageOf(view, now);
  const main = usage?.windows[0];
  if (usage === null || main === undefined) {
    return null;
  }
  const percent = Math.round(main.percent);
  const all = usage.windows.map((w) => `${WINDOW_LABEL[w.id]} ${Math.round(w.percent)}%`).join(', ');
  return { percent, level: levelOf(percent), title: `Claude 사용량: ${all}` };
}

/**
 * 메뉴에 놓을 것: 홈, 검색, 설치된 플랫폼, 아래쪽에 틀의 화면. 설치하지 않은 플랫폼은 보이지 않는다.
 * `last` 는 플랫폼마다 마지막에 보던 주소다. 다른 플랫폼에서 돌아오면 보던 자리로 가고, 그 플랫폼 안에서 누르면 첫 화면으로 간다.
 */
export function railItems(
  view: OverviewView | null,
  pathname: string,
  last: (id: string) => string | null,
): { readonly top: readonly RailItem[]; readonly bottom: readonly RailItem[] } {
  const here = pathname.split('/')[1] ?? '';
  const own = (id: keyof typeof ICONS, label: string, href: string, count = 0): RailItem => ({
    id,
    label,
    icon: ICONS[id],
    accent: null,
    href,
    current: here === href.slice(1),
    count,
    state: 'on',
    title: count > 0 ? `${label}, 확인할 일 ${count}건` : label,
  });
  const platforms = (view?.platforms ?? [])
    .filter((p) => p.state !== 'missing')
    .map((p): RailItem => {
      const count = p.status?.turns.length ?? 0;
      const state = p.state === 'running' ? 'on' : p.state === 'failed' ? 'err' : p.state === 'stopped' ? 'off' : 'busy';
      const extra = p.state !== 'running' ? `, ${STATE_LABEL[p.state]}` : count > 0 ? `, 확인할 일 ${count}건` : '';
      const current = here === p.id;
      const href = (current ? null : last(p.id)) ?? p.home;
      return {
        id: p.id,
        label: p.label,
        icon: p.icon ?? PLAIN_ICON,
        accent: p.accent,
        href,
        current,
        count,
        state,
        title: `${p.name}${extra}`,
      };
    });
  const turns = platforms.reduce((n, p) => n + p.count, 0);
  return {
    top: [
      own('home', '홈', '/', turns),
      { ...own('search', '검색', SEARCH_HREF), title: `검색 (${searchKeyLabel(isMac())})` },
      ...platforms,
    ],
    bottom: [
      own('notices', '알림', '/notices'),
      own('mobile', '모바일', '/mobile'),
      own('platforms', '플랫폼', '/platforms'),
      own('settings', '설정', '/settings'),
    ],
  };
}
