import type { AgentSpec, LookIcon, LookLight } from '@forgestead/agent-core/api/teams.ts';
import { type ReactNode, useId } from 'react';

export const LOOK_ICON: Readonly<Record<LookIcon, { readonly label: string; readonly d: string }>> = {
  compass: { label: '나침반', d: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.7 8.3l-2.2 5.2-5.2 2.2 2.2-5.2z' },
  layers: { label: '층', d: 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 16.5l9 5 9-5' },
  code: { label: '코드', d: 'M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14' },
  window: { label: '화면', d: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18' },
  server: {
    label: '서버',
    d: 'M5 4h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM5 14h14a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM8 7h.01M8 17h.01',
  },
  data: {
    label: '데이터',
    d: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  },
  leaf: { label: '잎', d: 'M6 18C4 10 10 4 20 4c0 10-5 16-14 14zM4 21c1.5-5 5-9 10-11.5' },
  flask: { label: '실험', d: 'M9 3h6M10 3v6l-5.5 9.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3M7.5 15h9' },
  search: { label: '돋보기', d: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM16.2 16.2L21 21' },
  chart: { label: '그래프', d: 'M5 20v-8M12 20V4M19 20v-11' },
  pen: { label: '펜', d: 'M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4' },
  send: { label: '보내기', d: 'M21 3L10 14M21 3l-7 18-4-7-7-4z' },
  list: { label: '점검표', d: 'M3.5 7l2 2 3.5-4M3.5 16l2 2 3.5-4M13 7h7.5M13 16h7.5' },
  shield: { label: '방패', d: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5' },
  spark: { label: '별', d: 'M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z' },
  bolt: { label: '번개', d: 'M13 3L5 14h6l-1 7 8-11h-6z' },
};

/** 같은 분야라도 저마다 조금씩 다르게 보이는 무늬. `glow` 는 빛 그러데이션의 주소 */
export const LOOK_LIGHT: Readonly<Record<LookLight, { readonly label: string; readonly draw: (glow: string) => ReactNode }>> = {
  dawn: { label: '빛', draw: (glow) => <circle cx="30" cy="18" r="46" fill={glow} /> },
  tide: {
    label: '물결',
    draw: () => (
      <g fill="#fff" fillOpacity=".125">
        <path d="M-4 62c20-18 34 8 54-4s32-20 58-8v60H-4z" />
        <path d="M-4 78c22-14 38 6 58-4s30-12 54-4v40H-4z" />
      </g>
    ),
  },
  ring: {
    label: '고리',
    draw: () => (
      <g fill="none" stroke="#fff" strokeOpacity=".17" strokeWidth="1.2">
        {[26, 42, 58, 74].map((r) => (
          <circle key={r} cx="82" cy="20" r={r} />
        ))}
      </g>
    ),
  },
  fold: {
    label: '면',
    draw: () => (
      <>
        <path d="M-4 70L70-4h40v40L36 110H-4z" fill="#fff" fillOpacity=".1" />
        <path d="M36 110L110 36v74z" fillOpacity=".1" />
      </>
    ),
  },
};

/** 에이전트의 모습. 색은 전문 분야(`f-…`)가 정한다. 이름은 늘 곁에 있어 읽어 주지 않는다. */
export function Orb({ a, size }: { readonly a: Pick<AgentSpec, 'field' | 'look'>; readonly size: number }) {
  const id = useId().replace(/\W/g, '');
  return (
    <svg className={`orb f-${a.field}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}a`} x1=".15" y1="0" x2=".8" y2="1">
          <stop className="c1" />
          <stop className="c2" offset=".85" />
        </linearGradient>
        <radialGradient id={`${id}l`}>
          <stop stopColor="#fff" stopOpacity=".42" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${id}a)`} />
      {LOOK_LIGHT[a.look.light].draw(`url(#${id}l)`)}
      <circle cx="50" cy="50" r="49" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="1.6" />
      <path className="glyph" d={LOOK_ICON[a.look.icon].d} transform="translate(29.6 29.6) scale(1.7)" />
    </svg>
  );
}
