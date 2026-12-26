import type { ClaudeState, ClaudeView } from '@api/claude.ts';
import type { OverviewView } from '@api/overview.ts';
import { type ReactNode, useState } from 'react';

import { api } from '../lib/api.ts';
import { claudeBadge } from '../lib/overview.ts';
import { current, setTheme, type Theme } from '../lib/theme.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Head, RefreshButton } from '../ui/bits.tsx';
import { NewShell, UpdateCheck } from '../ui/updates.tsx';
import { useAction } from '../ui/use-action.ts';
import { PaceSettings } from './Pace.tsx';
import { Platforms } from './Platforms.tsx';

const CLAUDE_EVERY_MS = 60_000;
/** 설치와 업데이트가 얼마나 됐는지 보인다 */
const UPDATES_EVERY_MS = 1_500;

/** 플랫폼의 설치와 활성화, 그 아래에 플랫폼을 가리지 않는 설정과 정보. 플랫폼마다 다른 설정은 그 플랫폼의 화면에 있다. */
export function Settings({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const claude = usePolled(api.claude.view, CLAUDE_EVERY_MS);
  const updates = usePolled(api.updates.view, UPDATES_EVERY_MS);
  return (
    <>
      <Head title="설정" sub="플랫폼을 설치하고 활성화하며, 모든 플랫폼에 적용되는 설정을 관리합니다." />
      {updates.value === null ? null : <NewShell shell={updates.value.shell} />}
      <Group
        title="플랫폼"
        sub="활성화한 플랫폼은 Forgestead와 함께 시작됩니다."
        tools={updates.value === null ? null : <UpdateCheck view={updates.value} reload={updates.reload} now={now} />}
      >
        <Platforms view={view} updates={updates.value} reload={updates.reload} />
      </Group>
      <Group title="공통" sub="모든 플랫폼에 함께 적용됩니다.">
        <div className="stack">
          <Appearance />
          <PaceSettings view={view} />
          {claude.value === null ? null : <Claude c={claude.value} view={view} reload={claude.reload} />}
          {updates.value === null ? null : <About version={updates.value.shell.version} />}
        </div>
      </Group>
    </>
  );
}

interface GroupProps {
  readonly title: string;
  readonly sub: string;
  readonly tools?: ReactNode;
  readonly children: ReactNode;
}

/** 설정의 한 묶음. 묶음 사이는 선으로 나눈다. */
function Group({ title, sub, tools, children }: GroupProps) {
  return (
    <section className="group narrow" aria-label={title}>
      <header className="head">
        <div>
          <h2>{title}</h2>
          <p className="sub">{sub}</p>
        </div>
        {tools}
      </header>
      {children}
    </section>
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

/** 플랫폼의 버전은 위의 「플랫폼」에 있다. */
function About({ version }: { readonly version: string }) {
  return (
    <section className="card">
      <h2>버전</h2>
      <dl className="facts">
        <dt>Forgestead</dt>
        <dd>{version}</dd>
      </dl>
    </section>
  );
}
