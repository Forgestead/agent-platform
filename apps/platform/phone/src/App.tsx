import type { DevicePlatform, HubPlatformId, PairStatus } from '@api/mobile.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { HubClient, HubRequestError } from './lib/hub.ts';
import { clearIdentity, type Identity, loadIdentity } from './lib/identity.ts';
import { usePoll } from './lib/poll.ts';
import { parseRoute, useHash } from './lib/route.ts';
import { DevScreens } from './screens/dev/index.tsx';
import { Home } from './screens/Home.tsx';
import { Pair } from './screens/Pair.tsx';
import { ResearchScreens } from './screens/research/index.tsx';
import { Settings } from './screens/Settings.tsx';
import { VideoScreens } from './screens/video/index.tsx';
import { ConfirmSheet, requestConfirm } from './ui/ConfirmSheet.tsx';
import { AppContext, type AppState, PLATFORM_NAMES } from './ui/hub-context.tsx';
import { Empty, Head, Note } from './ui/parts.tsx';
import { Toasts } from './ui/toast.tsx';

export function App() {
  const [identity, setIdentity] = useState<Identity | null | undefined>(undefined);
  useEffect(() => {
    loadIdentity().then(setIdentity, () => setIdentity(null));
  }, []);
  const forget = useCallback(() => {
    void clearIdentity().finally(() => setIdentity(null));
  }, []);
  if (identity === undefined) {
    return <div className="loading" role="status" aria-label="여는 중" />;
  }
  return (
    <>
      {identity === null ? <Pair onPaired={setIdentity} /> : <Paired key={identity.deviceId} identity={identity} forget={forget} />}
      <Toasts />
    </>
  );
}

function Paired({ identity, forget }: { readonly identity: Identity; readonly forget: () => void }) {
  const hub = useMemo(
    () => new HubClient(identity, { fetch: (url, init) => fetch(url, init), now: Date.now, confirm: requestConfirm }),
    [identity],
  );
  const [removed, setRemoved] = useState(false);
  const status = usePoll<PairStatus>(
    'status',
    async () => {
      try {
        return await hub.status();
      } catch (e) {
        // 서명이 맞지 않으면 PC 에서 해제했거나 승인 시간이 지났다
        if (e instanceof HubRequestError && e.status === 401) {
          setRemoved(true);
        }
        throw e;
      }
    },
    (s) => (s?.status === 'pending' ? 2000 : 60_000),
  );
  const active = status.data?.status === 'active';
  const platforms = usePoll<readonly DevicePlatform[] | null>(
    `platforms:${active}`,
    () => (active ? hub.platforms() : Promise.resolve(null)),
    15_000,
  );
  const reload = useCallback(async () => {
    await Promise.all([status.reload(), platforms.reload()]);
  }, [status.reload, platforms.reload]);

  if (removed) {
    return (
      <Center title="등록이 풀렸습니다">
        <p>PC에서 이 기기를 해제했거나, 승인하지 않은 채 시간이 지났거나, 모바일의 시각이 PC와 1분 넘게 다릅니다.</p>
        <button className="btn main wide" onClick={() => window.location.reload()}>
          다시 시도
        </button>
        <button className="btn plain wide" onClick={forget}>
          새로 등록하기
        </button>
      </Center>
    );
  }
  if (status.data?.status === 'pending') {
    return (
      <Center title="PC에서 승인하세요">
        <p>PC의 「모바일 연동」 화면에 뜬 숫자가 아래와 같으면 「승인」을 누릅니다.</p>
        <p className="big-code">{identity.verifyCode}</p>
        <button className="btn plain wide" onClick={forget}>
          처음부터 다시 시작
        </button>
      </Center>
    );
  }
  const state: AppState = { hub, status: status.data, platforms: platforms.data, reload, forget };
  return (
    <AppContext.Provider value={state}>
      <Shell error={status.error ?? platforms.error} />
      <ConfirmSheet />
    </AppContext.Provider>
  );
}

function Center({ title, children }: { readonly title: string; readonly children: React.ReactNode }) {
  return (
    <div className="center">
      <img src="/icon-192.png" alt="" width="64" height="64" />
      <h1>{title}</h1>
      {children}
    </div>
  );
}

const SCREENS: Readonly<Record<HubPlatformId, (p: { readonly path: readonly string[] }) => React.ReactNode>> = {
  dev: DevScreens,
  research: ResearchScreens,
  video: VideoScreens,
};

function Shell({ error }: { readonly error: string | null }) {
  const [first, ...rest] = parseRoute(useHash());
  const app = AppContext;
  // 플랫폼의 포인트 색(`styles.css`). 확인 창처럼 화면 밖에 뜨는 것도 같은 색이 되게 문서에 적는다
  useEffect(() => {
    document.documentElement.dataset.platform = first ?? '';
  }, [first]);
  return (
    <app.Consumer>
      {(state) => {
        const platforms = state?.platforms ?? [];
        const here = platforms.find((p) => p.id === first);
        const Screen = here === undefined ? null : SCREENS[here.id];
        return (
          <div className="app">
            <div className="page">
              {Screen !== null && here !== undefined ? (
                here.running ? (
                  <Screen path={rest} />
                ) : (
                  <Off name={here.name} />
                )
              ) : first === 'settings' ? (
                <Settings />
              ) : (
                <Home error={error} />
              )}
            </div>
            <nav className="bar" aria-label="화면">
              <BarLink href="#/" label="홈" icon="home" on={here === undefined && first !== 'settings'} />
              {platforms.map((p) => (
                <BarLink key={p.id} href={`#/${p.id}`} label={PLATFORM_NAMES[p.id]} icon={p.id} on={p.id === first} off={!p.running} />
              ))}
              <BarLink href="#/settings" label="설정" icon="settings" on={first === 'settings'} />
            </nav>
          </div>
        );
      }}
    </app.Consumer>
  );
}

function Off({ name }: { readonly name: string }) {
  return (
    <>
      <Head title={name} />
      <main>
        <Note tone="wait">PC에서 {name}가 꺼져 있습니다. PC에서 켜면 여기에 바로 나옵니다.</Note>
        <Empty>실행하던 작업과 기록은 PC에 그대로 있습니다.</Empty>
      </main>
    </>
  );
}

const ICONS: Readonly<Record<string, string>> = {
  home: 'M4 11l8-7 8 7M6 10v10h12V10',
  dev: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 5l-4 14',
  research: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 15h8',
  video: 'M4 5h16v14H4zM10 9l5 3-5 3z',
  settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
};

function BarLink({
  href,
  label,
  icon,
  on,
  off = false,
}: {
  readonly href: string;
  readonly label: string;
  readonly icon: string;
  readonly on: boolean;
  readonly off?: boolean;
}) {
  return (
    <a href={href} aria-current={on ? 'page' : undefined} className={off ? 'off' : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={ICONS[icon]} />
      </svg>
      {label}
    </a>
  );
}
