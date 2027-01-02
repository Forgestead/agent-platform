import type { PlatformOverview } from '@api/overview.ts';
import type { RunState } from '@api/platforms.ts';
import type { CSSProperties, ReactNode } from 'react';

import { PLAIN_ICON, STATE_LABEL } from '../lib/overview.ts';

export function Icon({ d, size = 18 }: { readonly d: string; readonly size?: number }) {
  return (
    <svg className="ic" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** 플랫폼의 포인트 색을 두 테마 모두 넘긴다. 고르는 것은 `shell.css` 의 `.tint` 다. */
export function tint(p: Pick<PlatformOverview, 'accent'> | undefined): CSSProperties | undefined {
  const accent = p?.accent ?? null;
  return accent === null ? undefined : ({ '--c-dark': accent.dark, '--c-light': accent.light } as CSSProperties);
}

export function PlatformIcon({ p }: { readonly p: PlatformOverview | undefined }) {
  return (
    <span className="tint" style={tint(p)}>
      <Icon d={p?.icon ?? PLAIN_ICON} />
    </span>
  );
}

/** 포인트 색으로 적은 플랫폼 이름 */
export function PlatformName({ p }: { readonly p: PlatformOverview }) {
  return (
    <b className="tint" style={tint(p)}>
      {p.label}
    </b>
  );
}

export function Who({ p }: { readonly p: PlatformOverview }) {
  return (
    <span className="who">
      <PlatformIcon p={p} />
      {p.label}
    </span>
  );
}

const TONE: Readonly<Record<RunState, string>> = {
  missing: '',
  stopped: '',
  starting: 'run',
  running: 'ok',
  stopping: 'run',
  failed: 'err',
};

export function StateBadge({ state }: { readonly state: RunState }) {
  return <span className={`badge ${TONE[state]}`}>{STATE_LABEL[state]}</span>;
}

export function Empty({ title, children }: { readonly title?: string; readonly children: ReactNode }) {
  return (
    <div className="empty">
      {title === undefined ? null : <b>{title}</b>}
      {children}
    </div>
  );
}

/** 아직 읽지 못한 카드. 자리를 지켜 다른 카드가 움직이지 않게 하고, 읽지 못하면 이유를 보인다. */
export function Waiting({ title, error }: { readonly title: string; readonly error: string | null }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {error === null ? <p className="m">불러오는 중</p> : <p className="err-text">{error}</p>}
    </section>
  );
}

export function Head({ title, sub, children }: { readonly title: string; readonly sub: string; readonly children?: ReactNode }) {
  return (
    <header className="head">
      <div>
        <h1>{title}</h1>
        <p className="sub">{sub}</p>
      </div>
      {children}
    </header>
  );
}

export const REFRESH_ICON = 'M20 11a8 8 0 0 0-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4L20 15M20 20v-5h-5';

/** 다시 확인하는 아이콘 단추. 확인하는 동안 돈다. */
export function RefreshButton({ label, busy, onClick }: { readonly label: string; readonly busy: boolean; readonly onClick: () => void }) {
  return (
    <button type="button" className={`icon-btn ${busy ? 'spin' : ''}`} title={label} aria-label={label} disabled={busy} onClick={onClick}>
      <Icon d={REFRESH_ICON} size={17} />
    </button>
  );
}
