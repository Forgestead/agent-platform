import type { ClaudeState, ClaudeView } from '@api/claude.ts';
import type { OverviewView } from '@api/overview.ts';
import { type ReactNode, useState, useSyncExternalStore } from 'react';

import { api } from '../lib/api.ts';
import { claudeBadge } from '../lib/overview.ts';
import { current, setTheme, type Theme } from '../lib/theme.ts';
import { usePolled } from '../lib/use-polled.ts';
import { Empty, RefreshButton } from '../ui/bits.tsx';
import { NewShell, UpdateCheck } from '../ui/updates.tsx';
import { useAction } from '../ui/use-action.ts';
import { Agents } from './Agents.tsx';
import { PaceSettings } from './Pace.tsx';
import { Platforms } from './Platforms.tsx';

const CLAUDE_EVERY_MS = 60_000;
/** 설치와 업데이트가 얼마나 됐는지 보인다 */
const UPDATES_EVERY_MS = 1_500;

const TABS = [
  { id: 'common', label: '기본' },
  { id: 'platforms', label: '플랫폼' },
  { id: 'agents', label: '에이전트' },
  { id: 'harness', label: '하네스' },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** 열린 탭은 주소(`/settings#agents`)에 남긴다. 새로고침과 다른 화면의 링크가 같은 탭을 연다. */
function useTab(): TabId {
  const hash = useSyncExternalStore(onHash, () => location.hash.slice(1));
  return TABS.find((t) => t.id === hash)?.id ?? 'common';
}

function onHash(changed: () => void): () => void {
  addEventListener('hashchange', changed);
  return () => removeEventListener('hashchange', changed);
}

/** 플랫폼을 가리지 않는 설정. 플랫폼마다 다른 설정은 그 플랫폼의 화면에 있다. */
export function Settings({ view, now }: { readonly view: OverviewView; readonly now: number }) {
  const tab = useTab();
  const updates = usePolled(api.updates.view, UPDATES_EVERY_MS);
  return (
    <>
      <header className="set-head">
        <h1>설정</h1>
        <nav aria-label="설정">
          {TABS.map((t) => (
            <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? 'page' : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
      </header>
      {updates.value === null ? null : <NewShell shell={updates.value.shell} />}
      {tab === 'common' ? (
        <Common view={view} version={updates.value?.shell.version ?? null} />
      ) : tab === 'platforms' ? (
        <Group
          title="플랫폼"
          sub="활성화한 플랫폼은 Forgestead와 함께 시작됩니다."
          tools={updates.value === null ? null : <UpdateCheck view={updates.value} reload={updates.reload} now={now} />}
        >
          <Platforms view={view} updates={updates.value} reload={updates.reload} />
        </Group>
      ) : tab === 'agents' ? (
        <Agents />
      ) : (
        <Empty title="하네스는 준비 중입니다">스킬과 MCP를 이곳에서 관리하게 됩니다.</Empty>
      )}
    </>
  );
}

function Common({ view, version }: { readonly view: OverviewView; readonly version: string | null }) {
  const claude = usePolled(api.claude.view, CLAUDE_EVERY_MS);
  return (
    <Group title="기본" sub="모든 플랫폼에 함께 적용됩니다.">
      <div className="stack">
        <Appearance />
        <PaceSettings view={view} />
        {claude.value === null ? null : <Claude c={claude.value} view={view} reload={claude.reload} />}
        {version === null ? null : <About version={version} />}
      </div>
    </Group>
  );
}

interface GroupProps {
  readonly title: string;
  readonly sub: string;
  readonly tools?: ReactNode;
  readonly children: ReactNode;
}

/** 탭 하나의 내용. 이름은 탭에 있어 다시 적지 않는다. */
function Group({ title, sub, tools, children }: GroupProps) {
  return (
    <section className="group narrow" aria-label={title}>
      <header className="head">
        <div>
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

/** 플랫폼의 버전은 「플랫폼」 탭에 있다. */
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
