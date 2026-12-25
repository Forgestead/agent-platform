import { SCREENS } from '@api/screens.ts';
import type { UsageSummary } from '@api/usage.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { PlatformSwitcher } from '@forgestead/ui/PlatformSwitcher.tsx';
import { Battery } from '@forgestead/ui/topbar/Battery.tsx';
import { NoticeBell } from '@forgestead/ui/topbar/NoticeBell.tsx';
import { useNotices } from '@forgestead/ui/topbar/notices.ts';
import { LiveAlert, TopBar as Bar } from '@forgestead/ui/topbar/TopBar.tsx';
import { useEffect, useState } from 'react';

import { api } from '../lib/api.ts';
import { useEvery } from '../lib/awake.tsx';
import { noticeOf, notices, pageName } from '../lib/notices.ts';
import { KEYS, readJson, readText, writeJson, writeText } from '../lib/storage.ts';
import { useLive } from '../lib/stream.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { linkTarget } from '../shell/routes.ts';
import { SUBTITLES } from '../shell/screen-views.tsx';
import { shell } from '../shell/shell.ts';
import { Gear, Logo, TAB_ICONS, Tool } from './icons.tsx';
import { maintainDialog, useMaintain } from './maintain-store.ts';
import { batteryView, isUsageSummary } from './views.ts';

const TABS = SCREENS.filter((s) => s.place === 'tab').map((s) => ({
  id: s.id,
  label: s.label,
  href: s.path,
  icon: TAB_ICONS[s.id]?.(),
  key: s.key ?? '',
}));

/** 강조할 탭. 탭 안의 화면이면 그 탭 */
function tabOf(active: string): string {
  const place = SCREENS.find((s) => s.id === active)?.place;
  return typeof place === 'object' ? place.inside : active;
}

/** 상단바. 뼈대는 세 플랫폼이 같다(packages/ui 의 `topbar/`). 단축키는 셸(`Shell.tsx`)이, 링크는 문서의 링크 처리기가 받는다. */
export function TopBar({ active }: { readonly active: string }) {
  const theme = useTheme();
  return (
    <Bar
      name="Dev Agent"
      subtitle={SUBTITLES[active] ?? '에이전트 플랫폼'}
      home="/home"
      logo={<Logo />}
      tabs={TABS}
      active={tabOf(active)}
      switcher={<Switcher active={active} />}
      alert={<Live screen={active} />}
      tools={
        <>
          <Version />
          <Usage />
          <Inbox />
        </>
      }
      maintain={
        <>
          <MaintainButton />
          <SettingsButton on={active === 'settings'} />
        </>
      }
      theme={theme}
      onTheme={toggleTheme}
    />
  );
}

/** 플랫폼 전환. 알림함이나 플랫폼 관리 창이 열리면 닫힌다. */
function Switcher({ active }: { readonly active: string }) {
  const noticesOpen = useNotices(notices).open;
  const maintainOpen = useMaintain().open;
  // 390px 에서는 메뉴와 알림함이 둘 다 화면 폭이라 겹친다. 메뉴를 열 때 알림함을 닫는다
  return (
    <PlatformSwitcher
      self="dev"
      platforms={api.platforms}
      page={active}
      covered={noticesOpen || maintainOpen}
      onOpen={() => notices.setOpen(false)}
    />
  );
}

/** 실시간 이벤트를 받는 화면(리서치)의 연결 상태. 그 화면이 보일 때만 */
function Live({ screen }: { readonly screen: string }) {
  return <LiveAlert state={useLive(screen) ?? 'on'} />;
}

function Version() {
  const [v, setV] = useState(() => readText(KEYS.version, 'session') ?? '');
  useEffect(() => {
    api
      .status()
      .then((st) => {
        setV(st.version);
        writeText(KEYS.version, st.version, 'session');
      })
      .catch(() => {});
  }, []);
  return (
    <a className="ver" id="verTag" href={appUrl('/settings#s=system')} title="Dev Agent 버전 — 설정 > 시스템">
      {v ? `v${v}` : ''}
    </a>
  );
}

function Usage() {
  // 화면을 옮길 때 비었다 채워지지 않게 직전 값을 먼저(모양이 맞을 때만 — 옛 화면이 오류 응답을 저장했을 수 있다)
  const [d, setD] = useState<UsageSummary | null | undefined>(() => {
    const cached = readJson<unknown>(KEYS.usage, 'session');
    return isUsageSummary(cached) ? cached : undefined;
  });
  useEvery(async () => {
    try {
      const u = await api.usage();
      setD(isUsageSummary(u) ? u : null);
      writeJson(KEYS.usage, u, 'session');
    } catch {
      setD(null);
    }
  }, 60_000);
  if (d === undefined) {
    return null;
  }
  return <Battery view={batteryView(d)} detail="/home" />;
}

/** 알림의 링크(`/research#r=…` 등, 옛 기록의 `/research.html#…` 도)는 탭 이동으로, `#maintain` 은 플랫폼 관리 창으로 연다. */
function openNotice(link: string): boolean {
  if (link === '#maintain') {
    void maintainDialog.open();
    return true;
  }
  const t = linkTarget(appUrl(link), location.href, location.origin);
  if (t === null) {
    return false;
  }
  shell.open(t);
  return true;
}

function Inbox() {
  useEvery(async () => {
    try {
      notices.setServer((await api.notifications()).items.map(noticeOf));
    } catch {
      // 다음 조회에서 다시
    }
  }, 60_000);
  return (
    <NoticeBell
      notices={notices}
      pageName={pageName}
      hint="이슈와 질의의 진행 상황, 저장이나 실패 같은 화면 안내가 여기에 표시됩니다."
      onOpen={openNotice}
    />
  );
}

function SettingsButton({ on }: { readonly on: boolean }) {
  return (
    <a
      className={`icon-btn${on ? ' on' : ''}`}
      id="settingsBtn"
      href={appUrl('/settings')}
      title="설정 (Alt+5)"
      aria-label="설정"
      aria-current={on ? 'page' : undefined}
    >
      <Gear size={16} />
    </a>
  );
}

function MaintainButton() {
  const { info, lastEnabled } = useMaintain();
  useEvery(() => maintainDialog.refresh(), 60_000);
  // 「재시작 적용」 뒤 다시 열렸으면 하던 대화로 돌아온다
  useEffect(() => {
    if (readText(KEYS.maintReopen, 'session') === '1') {
      writeText(KEYS.maintReopen, null, 'session');
      void maintainDialog.open();
    }
  }, []);
  const enabled = info === null ? lastEnabled : info.enabled;
  const running = info?.enabled === true && info.runningId !== null;
  return (
    <button
      type="button"
      className={`icon-btn${running ? ' run' : ''}`}
      id="maintBtn"
      title={`${running ? '플랫폼 관리: 작업 중' : '플랫폼 관리'} (Alt+M)`}
      aria-label={running ? '플랫폼 관리: 작업 중' : '플랫폼 관리'}
      hidden={!enabled}
      onClick={() => void maintainDialog.open()}
    >
      <Tool />
    </button>
  );
}
