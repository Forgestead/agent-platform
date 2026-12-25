import type { ClaudeState, ClaudeView } from '@api/claude.ts';
import type { OverviewView } from '@api/overview.ts';
import type { UpdatesView } from '@api/updates.ts';
import { useState } from 'react';

import { api } from '../lib/api.ts';
import { claudeBadge } from '../lib/overview.ts';
import { current, setTheme, type Theme } from '../lib/theme.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Head, RefreshButton } from '../ui/bits.tsx';
import { NewShell, UpdateCheck } from '../ui/updates.tsx';
import { useAction } from '../ui/use-action.ts';
import { PaceSettings } from './Pace.tsx';

const CLAUDE_EVERY_MS = 60_000;
const UPDATES_EVERY_MS = 10_000;

/** 플랫폼을 가리지 않는 설정과 정보. 플랫폼마다 다른 설정은 그 플랫폼의 화면에 있다. */
export function Settings({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const claude = usePolled(api.claude.view, CLAUDE_EVERY_MS);
  const updates = usePolled(api.updates.view, UPDATES_EVERY_MS);
  return (
    <>
      <Head title="설정" sub="모든 플랫폼에 함께 적용됩니다." />
      {updates.value === null ? null : <NewShell shell={updates.value.shell} />}
      <div className="stack narrow">
        <Appearance />
        <PaceSettings view={view} />
        {claude.value === null ? null : <Claude c={claude.value} view={view} reload={claude.reload} />}
        {updates.value === null ? null : <About updates={updates.value} view={view} reload={updates.reload} now={now} />}
      </div>
    </>
  );
}

const THEMES: readonly { readonly id: Theme; readonly label: string }[] = [
  { id: 'light', label: '라이트' },
  { id: 'dark', label: '다크' },
];

function Appearance() {
  const [theme, set] = useState(current);
  return (
    <section className="card">
      <h2>화면</h2>
      <dl className="facts">
        <dt>테마</dt>
        <dd>
          <span className="seg" role="radiogroup" aria-label="테마">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={theme === t.id}
                className={`tab ${theme === t.id ? 'sel' : ''}`}
                onClick={() => {
                  setTheme(t.id);
                  set(t.id);
                }}
              >
                {t.label}
              </button>
            ))}
          </span>
        </dd>
      </dl>
    </section>
  );
}

/** 연결되지 않았을 때 할 일 */
const HOW: Readonly<Partial<Record<ClaudeState, string>>> = {
  missing: 'Claude Code를 설치하고 터미널에서 claude를 실행해 로그인한 뒤 다시 확인하세요.',
  'signed-out': '터미널에서 claude를 실행해 로그인한 뒤 다시 확인하세요.',
  unknown: '이 버전은 로그인 상태를 알려 주지 않습니다. 터미널에서 claude update를 실행해 업데이트하세요.',
};

function Claude({ c, view, reload }: { readonly c: ClaudeView; readonly view: OverviewView; readonly reload: () => Promise<void> }) {
  const { busy, error, run } = useAction(reload);
  const badge = claudeBadge(c.state, view);
  const how = error ?? HOW[c.state];
  return (
    <section className="card">
      <h2>
        Claude Code <span className={`badge ${badge.tone}`}>{badge.label}</span>
        <RefreshButton label="다시 확인" busy={busy} onClick={() => run(api.claude.check)} />
      </h2>
      <dl className="facts">
        {c.account === null ? null : (
          <>
            <dt>계정</dt>
            <dd>{c.account}</dd>
          </>
        )}
        <dt>버전</dt>
        <dd>{c.version ?? '-'}</dd>
        {c.path === null ? null : (
          <>
            <dt>경로</dt>
            <dd className="mono">{c.path}</dd>
          </>
        )}
      </dl>
      {how === undefined ? null : <p className="m">{how}</p>}
    </section>
  );
}

interface AboutProps {
  readonly updates: UpdatesView;
  readonly view: OverviewView;
  readonly reload: () => Promise<void>;
  readonly now: number;
}

function About({ updates, view, reload, now }: AboutProps) {
  const outdated = (id: string): boolean => updates.platforms.some((u) => u.id === id && u.outdated);
  return (
    <section className="card">
      <h2>
        버전
        <UpdateCheck view={updates} reload={reload} now={now} />
      </h2>
      <dl className="facts">
        <dt>Forgestead</dt>
        <dd>{updates.shell.version}</dd>
        {view.platforms
          .filter((p) => p.state !== 'missing')
          .map((p) => (
            <Version
              key={p.id}
              name={p.name}
              version={p.version ?? updates.platforms.find((u) => u.id === p.id)?.installed ?? '-'}
              outdated={outdated(p.id)}
            />
          ))}
      </dl>
    </section>
  );
}

function Version({ name, version, outdated }: { readonly name: string; readonly version: string; readonly outdated: boolean }) {
  return (
    <>
      <dt>{name}</dt>
      <dd>
        {version}
        {outdated ? (
          <a className="badge info" href="/platforms">
            업데이트 있음
          </a>
        ) : null}
      </dd>
    </>
  );
}
