import { projectIdOf, screenPath, type ScreenRoute } from '@api/screens.ts';
import type { JobView, SystemStatus } from '@api/types.ts';
import { MaintainButton } from '@forgestead/ui/maintain/MaintainButton.tsx';
import { useMaintain } from '@forgestead/ui/maintain/store.ts';
import { PlatformSwitcher } from '@forgestead/ui/PlatformSwitcher.tsx';
import { SettingsButton } from '@forgestead/ui/settings/SettingsButton.tsx';
import { useNotices } from '@forgestead/ui/topbar/notices.ts';
import { StatusTools } from '@forgestead/ui/topbar/StatusTools.tsx';
import { LiveAlert, TopBar as Bar, type TopTab } from '@forgestead/ui/topbar/TopBar.tsx';
import { useEffect, useState } from 'react';

import { api } from '../lib/api.ts';
import { useLiveState } from '../lib/events.ts';
import { notices } from '../lib/notices.ts';
import { navigate, onLink } from '../lib/router.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { useLoad } from '../lib/use-load.ts';
import { useYouTube, youtubeAlert } from '../lib/youtube.ts';
import { Clock, Logo, Queue, SCREEN_ICONS } from '../ui/icons.tsx';
import { runningJobFor } from './drawer-jobs.ts';
import { drawer, useDrawer } from './drawer-store.ts';
import { maintain } from './maintain.ts';

const LIST_TAB: TopTab = { id: 'board', label: '프로젝트 목록', href: '/', icon: SCREEN_ICONS.board(), key: '1' };
const CHANNEL_TAB: TopTab = { id: 'channel', label: '채널', href: '/channel', icon: SCREEN_ICONS.channel(), key: '2' };

/** 「작업 보드」는 프로젝트 안의 화면이다. 밖에서 누르면 마지막에 보던 프로젝트로 간다. 프로젝트가 없으면 두지 않는다. */
function tabsFor(work: ScreenRoute | null): readonly TopTab[] {
  return work === null
    ? [LIST_TAB, CHANNEL_TAB]
    : [LIST_TAB, { id: 'work', label: '작업 보드', href: screenPath(work), icon: SCREEN_ICONS.work(), key: 'W' }, CHANNEL_TAB];
}

/**
 * 상단바. 뼈대는 세 플랫폼이 같다(packages/ui 의 `topbar/`). 탭은 어느 화면에서나 프로젝트 목록, 작업 보드, 채널이고, 설정은
 * 오른쪽 톱니바퀴다. 프로젝트를 열면 「작업 보드」가 켜진다(목록과 프로젝트 안이 같은 화면으로 보이지 않게).
 * 프로젝트의 이름과 단계는 화면 안의 머리(`ProjectHead.tsx`)에 있다. 단축키는 App 이 받는다.
 */
export function TopBar({ route, work }: { readonly route: ScreenRoute; readonly work: ScreenRoute | null }) {
  const projectId = projectIdOf(route);
  const theme = useTheme();
  const jobs = useActiveJobs();
  return (
    <Bar
      name="Video Agent"
      subtitle="유튜브 영상 제작"
      home="/"
      logo={<Logo />}
      tabs={tabsFor(work)}
      active={projectId === null ? route.screen : 'work'}
      onLink={onLink}
      switcher={<Switcher page={screenPath(route)} />}
      work={<QueueButton jobs={jobs.data ?? []} projectId={projectId} />}
      alert={<Live />}
      tools={
        <>
          <Version />
          <Inbox signal={jobs.data} />
        </>
      }
      maintain={
        <>
          <MaintainButton maintain={maintain} />
          <Settings on={route.screen === 'settings'} />
        </>
      }
      theme={theme}
      onTheme={toggleTheme}
    />
  );
}

/** 톱니바퀴. 유튜브 연결이 끊겼으면 점을 찍고, 누르면 그 구획을 연다. */
function Settings({ on }: { readonly on: boolean }) {
  const alert = youtubeAlert(useYouTube().data);
  return <SettingsButton href={alert === null ? '/settings' : '/settings#s=youtube'} on={on} shortcut="3" alert={alert} onLink={onLink} />;
}

/** 혼자 띄웠을 때의 사용량과 알림 */
function Inbox({ signal }: { readonly signal: unknown }) {
  return (
    <StatusTools
      notices={notices}
      signal={signal}
      hint="완료된 작업과 실패한 요청이 여기에 표시됩니다."
      onOpen={(link) => {
        drawer.close();
        navigate(link);
      }}
    />
  );
}

function useActiveJobs() {
  return useLoad(
    'active-jobs',
    () => api.jobs({ active: true, limit: 200 }),
    (e) => e.type === 'job',
  );
}

/** 플랫폼 전환. 작업과 활동 서랍이나 플랫폼 관리 창이 열리면 닫힌다. */
function Switcher({ page }: { readonly page: string }) {
  const drawerOpen = useDrawer().open;
  const maintainOpen = useMaintain(maintain).open;
  // 서랍은 좁은 화면에서 메뉴를 덮으므로 메뉴를 열 때 닫는다
  const noticesOpen = useNotices(notices).open;
  return (
    <PlatformSwitcher
      self="video"
      platforms={api.platforms}
      page={page}
      covered={drawerOpen || maintainOpen || noticesOpen}
      onOpen={() => {
        drawer.close();
        notices.setOpen(false);
      }}
    />
  );
}

/**
 * 작업 줄 단추(research 와 같은 꼴): 도는 작업과 줄 선 작업 수(모든 프로젝트). 사용량 한도로 멈췄으면 풀리는 시각.
 * 누르면 활동 서랍(모든 프로젝트)을 열고, 지금 프로젝트의 도는 작업을, 없으면 다른 프로젝트의 도는 작업을 고른다.
 * 좁은 폭에서는 글을 빼고 수만 남긴다.
 */
function QueueButton({ jobs: list, projectId }: { readonly jobs: readonly JobView[]; readonly projectId: number | null }) {
  const status = useLoad(
    'status',
    () => api.status(),
    (e) => e.type === 'queue',
  );
  const d = useDrawer();
  const runningJob = runningJobFor(list, projectId);
  const running = list.filter((j) => j.status === 'RUNNING').length;
  const queued = list.filter((j) => j.status === 'QUEUED').length;
  const pausedUntil = status.data?.queue.pausedUntil ?? null;
  const until = pausedUntil === null ? '' : hourMinute(pausedUntil);
  const label =
    pausedUntil !== null
      ? `작업 큐 일시 중지(사용량 한도, ${until} 쯤 다시 시작), 대기 ${queued}개`
      : running + queued === 0
        ? '실행 중인 작업 없음'
        : `실행 중인 작업 ${running}개, 대기 중인 작업 ${queued}개`;
  return (
    <button
      type="button"
      className={`qbtn${running > 0 && pausedUntil === null ? ' run' : ''}${pausedUntil !== null ? ' paused' : ''}`}
      onClick={() => drawer.open(runningJob?.id ?? null)}
      aria-expanded={d.open}
      aria-label={`작업과 활동 서랍: ${label}`}
      title={`${label} (Alt+J)`}
    >
      {pausedUntil !== null ? <Clock /> : running > 0 ? <span className="spin" aria-hidden /> : <Queue />}
      {pausedUntil !== null ? (
        <span className="qt" aria-hidden>
          <b>멈춤</b>
          <span className="ql">{until}까지</span>
          <span className="qsep" />
          <b>{queued}</b>
          <span className="ql">대기</span>
        </span>
      ) : (
        <span className="qt" aria-hidden>
          <b>{running}</b>
          <span className="ql">실행 중</span>
          <span className="qsep" />
          <b>{queued}</b>
          <span className="ql">대기</span>
        </span>
      )}
    </button>
  );
}

function hourMinute(ms: number): string {
  return new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
}

const LIVE = { open: 'on', connecting: 'connecting', closed: 'retry' } as const;

function Live() {
  return <LiveAlert state={LIVE[useLiveState()]} />;
}

function Version() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  useEffect(() => {
    api.status().then(setStatus, () => setStatus(null));
  }, []);
  if (status === null) {
    return null;
  }
  const model = status.model ?? 'Claude Code 기본 모델';
  return (
    <span className="ver" title={`Video Agent ${status.version} · 모델: ${model} · 홈: ${status.home}`}>
      v{status.version}
    </span>
  );
}
