import type { HubPlatformId } from '@api/mobile.ts';

/** 플랫폼의 그림은 PC 의 왼쪽 메뉴(소개서의 `icon`)와 같다 */
const ICONS = {
  home: 'M4 11l8-7 8 7M6 10v10h12V10',
  dev: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14',
  research: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9',
  video: 'M4 6h11v12H4zM15 10.5l5-3v9l-5-3',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chat: 'M4 5h16v11H9l-5 4z',
  folder: 'M3 6h6l2 2h10v11H3z',
  repeat: 'M4 11a7 7 0 0 1 12-4l3 3M20 13a7 7 0 0 1-12 4l-3-3M19 5v5h-5M5 19v-5h5',
  bell: 'M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15zM10 21h4',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  reload: 'M20 11a8 8 0 1 0-2.3 6M20 5v6h-6',
  photo: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15 9.5h.01',
  close: 'M6 6l12 12M18 6L6 18',
  chevron: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  plus: 'M12 5v14M5 12h14',
  alert: 'M12 6.5v7M12 17.5h.01',
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, className }: { readonly name: IconName; readonly className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d={ICONS[name]} />
    </svg>
  );
}

/** 어느 플랫폼의 일인지 색과 그림으로 알린다 */
export function Tile({ platform }: { readonly platform: HubPlatformId }) {
  return (
    <span className="tile" data-tint={platform}>
      <Icon name={platform} />
    </span>
  );
}
