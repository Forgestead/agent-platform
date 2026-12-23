import type { PlatformOverview } from '@api/overview.ts';
import type { RunState } from '@api/platforms.ts';
import type { ReactNode } from 'react';

import { PLAIN_ICON, STATE_LABEL } from '../lib/overview.ts';

export function Icon({ d, size = 18 }: { readonly d: string; readonly size?: number }) {
  return (
    <svg className="ic" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function Who({ p }: { readonly p: PlatformOverview }) {
  return (
    <span className="who">
      <Icon d={p.icon ?? PLAIN_ICON} />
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

/** 다시 확인하는 아이콘 단추. 확인하는 동안 돈다. */
export function RefreshButton({ label, busy, onClick }: { readonly label: string; readonly busy: boolean; readonly onClick: () => void }) {
  return (
    <button type="button" className={`icon-btn ${busy ? 'spin' : ''}`} title={label} aria-label={label} disabled={busy} onClick={onClick}>
      <Icon d="M20 11a8 8 0 0 0-14.3-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.3 4L20 15M20 20v-5h-5" size={17} />
    </button>
  );
}
