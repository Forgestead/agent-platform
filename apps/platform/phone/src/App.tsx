import type { DeviceOverview, DevicePlatform, HubPlatformId, PairStatus } from '@api/mobile.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { HubClient, HubRequestError } from './lib/hub.ts';
import { clearIdentity, type Identity, loadIdentity } from './lib/identity.ts';
import { openHref } from './lib/open.ts';
import { usePoll } from './lib/poll.ts';
import { parseRoute, useHash } from './lib/route.ts';
import { DevScreens } from './screens/dev/index.tsx';
import { Home } from './screens/Home.tsx';
import { Pair } from './screens/Pair.tsx';
import { ResearchScreens } from './screens/research/index.tsx';
import { Settings } from './screens/Settings.tsx';
import { VideoScreens } from './screens/video/index.tsx';
import { ConfirmSheet, requestConfirm } from './ui/ConfirmSheet.tsx';
import { AppContext, type AppState, PLATFORM_NAMES, useHub } from './ui/hub-context.tsx';
import { Icon, type IconName } from './ui/icons.tsx';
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
  // 홈과 설정, 아래 막대의 수가 함께 쓴다. 읽지 못해도 화면은 그대로 쓸 수 있어 오류를 따로 알리지 않는다
  const overview = usePoll<DeviceOverview | null>(`overview:${active}`, () => (active ? hub.overview() : Promise.resolve(null)), 15_000);
  const reload = useCallback(async () => {
    await Promise.all([status.reload(), platforms.reload()]);
  }, [status.reload, platforms.reload]);

  const refresh = useCallback(() => void overview.reload(), [overview.reload]);

  if (removed) {
    return (
      <Center title="등록이 해제되었습니다">
        <p>PC에서 이 기기의 등록을 해제했거나, 승인 시간이 지났거나, 이 기기의 시각이 PC와 1분 넘게 다릅니다.</p>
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
        <p>PC의 「모바일」 화면에 표시된 숫자가 아래와 같으면 「승인」을 누릅니다.</p>
        <p className="big-code">{identity.verifyCode}</p>
        <button className="btn plain wide" onClick={forget}>
          처음부터 다시 시작
        </button>
      </Center>
    );
  }
  const state: AppState = { hub, status: status.data, platforms: platforms.data, overview: overview.data, reload, refresh, forget };
  return (
    <AppContext.Provider value={state}>
      <Shell error={status.error ?? platforms.error ?? overview.error} />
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
  // 플랫폼의 포인트 색(`styles/theme.css`). 확인 창처럼 화면 밖에 뜨는 것도 같은 색이 되게 문서에 적는다
  useEffect(() => {
    document.documentElement.dataset.platform = first ?? '';
  }, [first]);
  return (
    <app.Consumer>
      {(state) => {
        const platforms = state?.platforms ?? [];
        // 알림으로 막 열면 플랫폼 목록이 아직 없다. 그때 홈을 보이면 다른 화면이 열린 것으로 보인다
        const waiting = state?.platforms == null && first !== undefined && first in SCREENS;
        const here = platforms.find((p) => p.id === first);
        const Screen = here === undefined ? null : SCREENS[here.id];
        return (
          <div className="app">
            <div className="page">
              {Screen !== null && here !== undefined ? (
                here.running ? (
                  rest[0] === 'open' ? (
                    <Opening key={rest.join('/')} platform={here.id} id={rest[1] ?? ''} link={rest[2] ?? ''} />
                  ) : (
                    <Screen path={rest} />
                  )
                ) : (
                  <Off name={PLATFORM_NAMES[here.id]} />
                )
              ) : waiting ? (
                <Loading title={PLATFORM_NAMES[first as HubPlatformId]} error={error} />
              ) : first === 'settings' ? (
                <Settings />
              ) : (
                <Home error={error} />
              )}
            </div>
            <nav className="bar" aria-label="화면">
              <BarLink href="#/" label="홈" icon="home" on={here === undefined && !waiting && first !== 'settings'} />
              {platforms.map((p) => (
                <BarLink
                  key={p.id}
                  href={`#/${p.id}`}
                  label={PLATFORM_NAMES[p.id]}
                  icon={p.id}
                  on={p.id === first}
                  off={!p.running}
                  count={state?.overview?.turns[p.id] ?? 0}
                />
              ))}
              <BarLink href="#/settings" label="설정" icon="settings" on={first === 'settings'} />
            </nav>
          </div>
        );
      }}
    </app.Consumer>
  );
}

function Loading({ title, error = null }: { readonly title: string; readonly error?: string | null }) {
  return (
    <>
      <Head title={title} />
      <main>{error === null ? <div className="loading" role="status" aria-label="여는 중" /> : <Note tone="fail">{error}</Note>}</main>
    </>
  );
}

/** 알림이 가리킨 일의 화면을 찾아 연다. 「뒤로」가 여기로 돌아오지 않게 주소를 바꿔 쓴다 */
function Opening({ platform, id, link }: { readonly platform: HubPlatformId; readonly id: string; readonly link: string }) {
  const hub = useHub();
  useEffect(() => {
    let left = false;
    void openHref(platform, id, link, (path) => hub.get(platform, path)).then((to) => {
      if (!left) {
        window.location.replace(to);
      }
    });
    return () => {
      left = true;
    };
  }, [hub, platform, id, link]);
  return <Loading title={PLATFORM_NAMES[platform]} />;
}

function Off({ name }: { readonly name: string }) {
  return (
    <>
      <Head title={name} />
      <main>
        <Note tone="wait">{name} 플랫폼이 중지되어 있습니다. PC에서 활성화하면 여기에 바로 나옵니다.</Note>
        <Empty>작업과 기록은 PC에 그대로 있습니다.</Empty>
      </main>
    </>
  );
}

function BarLink({
  href,
  label,
  icon,
  on,
  off = false,
  count = 0,
}: {
  readonly href: string;
  readonly label: string;
  readonly icon: IconName;
  readonly on: boolean;
  readonly off?: boolean;
  /** 확인할 일의 수 */
  readonly count?: number;
}) {
  return (
    <a href={href} aria-current={on ? 'page' : undefined} className={off ? 'off' : undefined}>
      <Icon name={icon} />
      {label}
      {count > 0 && <b aria-label={`확인할 일 ${count}건`}>{count > 99 ? '99+' : count}</b>}
    </a>
  );
}
