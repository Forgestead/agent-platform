import type { ReactNode } from 'react';

/** 선 아이콘(24 격자, 굵기 2). 장식이라 스크린 리더에는 숨긴다. */
function Svg({ size = 16, sw = 2, children }: { readonly size?: number; readonly sw?: number; readonly children: ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

type P = { readonly size?: number };

export const Logo = ({ size = 20 }: P) => (
  <Svg size={size}>
    <path d="M7 3h8l4 4v14H7z" />
    <path d="M15 3v4h4M10 12h6M10 16h4" />
  </Svg>
);
/** 플랫폼 전환 단추(격자 넷). dev, video 와 같은 그림이다. */
export const Apps = ({ size }: P) => (
  <Svg size={size}>
    <rect x="3" y="3" width="7" height="7" rx="1.5" />
    <rect x="14" y="3" width="7" height="7" rx="1.5" />
    <rect x="3" y="14" width="7" height="7" rx="1.5" />
    <rect x="14" y="14" width="7" height="7" rx="1.5" />
  </Svg>
);
export const Arrow = ({ size = 14 }: P) => (
  <Svg size={size} sw={2.5}>
    <path d="M5 12h14M12 5l7 7-7 7" />
  </Svg>
);
/** 플랫폼 관리(렌치). dev, video 와 같은 그림이다. */
export const Tool = ({ size }: P) => (
  <Svg size={size}>
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  </Svg>
);
export const Branch = ({ size = 13 }: P) => (
  <Svg size={size}>
    <circle cx="6" cy="5" r="2.5" />
    <circle cx="6" cy="19" r="2.5" />
    <circle cx="18" cy="8" r="2.5" />
    <path d="M6 7.5v9M18 10.5c0 3-3 4-6 4.5-2 .3-3.5 1-3.5 2.5" />
  </Svg>
);
export const Sun = ({ size }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </Svg>
);
export const Moon = ({ size }: P) => (
  <Svg size={size}>
    <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
  </Svg>
);
export const Gauge = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M3 13a9 9 0 0 1 18 0" />
    <path d="M12 13l4-4M3 17h18" />
  </Svg>
);
export const Book = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" />
    <path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5" />
  </Svg>
);
export const Flask = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M9 3h6M10 3v6L4.5 18.5A2 2 0 0 0 6.2 21.5h11.6a2 2 0 0 0 1.7-3L14 9V3" />
    <path d="M7 15h10" />
  </Svg>
);
export const Chat = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </Svg>
);
export const Folder = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </Svg>
);
export const Chevron = ({ size = 14 }: P) => (
  <Svg size={size} sw={2.4}>
    <path d="M6 9l6 6 6-6" />
  </Svg>
);
export const ChevronRight = ({ size = 14 }: P) => (
  <Svg size={size} sw={2.4}>
    <path d="M9 6l6 6-6 6" />
  </Svg>
);
export const Back = ({ size = 15 }: P) => (
  <Svg size={size} sw={2.2}>
    <path d="M19 12H5M12 19l-7-7 7-7" />
  </Svg>
);
export const X = ({ size = 15 }: P) => (
  <Svg size={size} sw={2.4}>
    <path d="M18 6L6 18M6 6l12 12" />
  </Svg>
);
export const Plus = ({ size = 15 }: P) => (
  <Svg size={size} sw={2.4}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);
export const Check = ({ size = 14 }: P) => (
  <Svg size={size} sw={2.6}>
    <path d="M20 6L9 17l-5-5" />
  </Svg>
);
export const Trash = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
  </Svg>
);
export const Gear = ({ size = 15 }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
  </Svg>
);
export const Layers = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M12 2l10 5-10 5L2 7z" />
    <path d="M2 17l10 5 10-5M2 12l10 5 10-5" />
  </Svg>
);
export const Upload = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
  </Svg>
);
export const Download = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
  </Svg>
);
export const Refresh = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M21 12a9 9 0 1 1-2.6-6.4L21 8" />
    <path d="M21 3v5h-5" />
  </Svg>
);
export const External = ({ size = 13 }: P) => (
  <Svg size={size}>
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" />
  </Svg>
);
export const Search = ({ size = 15 }: P) => (
  <Svg size={size}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.3-4.3" />
  </Svg>
);
export const Send = ({ size = 16 }: P) => (
  <Svg size={size}>
    <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" />
  </Svg>
);
export const Stop = ({ size = 13 }: P) => (
  <Svg size={size}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
  </Svg>
);
export const Play = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M7 4l13 8-13 8z" />
  </Svg>
);
export const Doc = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <path d="M14 3v6h6M8 13h8M8 17h5" />
  </Svg>
);
export const Bulb = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z" />
  </Svg>
);
export const ListCheck = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M10 6h11M10 12h11M10 18h11M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17" />
  </Svg>
);
export const Chart = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M3 3v18h18" />
    <path d="M8 17V11M13 17V7M18 17v-4" />
  </Svg>
);
export const Clock = ({ size = 15 }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </Svg>
);
export const Warn = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    <path d="M12 9v4M12 17h.01" />
  </Svg>
);
export const Info = ({ size = 15 }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4M12 8h.01" />
  </Svg>
);
export const Target = ({ size = 15 }: P) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" />
  </Svg>
);
export const Terminal = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M4 17l6-6-6-6M12 19h8" />
  </Svg>
);
export const Image = ({ size = 15 }: P) => (
  <Svg size={size}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="M21 15l-5-5L5 21" />
  </Svg>
);
export const Table = ({ size = 15 }: P) => (
  <Svg size={size}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M3 15h18M9 4v16" />
  </Svg>
);
export const Edit = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
  </Svg>
);
export const Sparkle = ({ size = 14 }: P) => (
  <Svg size={size}>
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M19 17l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
  </Svg>
);
export const Link = ({ size = 13 }: P) => (
  <Svg size={size}>
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  </Svg>
);
export const Queue = ({ size = 15 }: P) => (
  <Svg size={size}>
    <path d="M4 6h16M4 12h10M4 18h7" />
    <circle cx="18" cy="16" r="3" />
  </Svg>
);
