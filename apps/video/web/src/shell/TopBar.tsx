import {
  PROJECT_SCREEN_LABELS,
  PROJECT_SCREENS,
  projectIdOf,
  type ProjectScreen,
  screenPath,
  type ScreenRoute,
  TAB_SCREENS,
} from '@api/screens.ts';
import type { StageName } from '@api/stage-data.ts';
import type { JobView, ProjectSummary, SystemStatus } from '@api/types.ts';
import { MaintainButton } from '@forgestead/ui/maintain/MaintainButton.tsx';
import { useMaintain } from '@forgestead/ui/maintain/store.ts';
import { PlatformSwitcher } from '@forgestead/ui/PlatformSwitcher.tsx';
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
import { Clock, Logo, Queue, SCREEN_ICONS } from '../ui/icons.tsx';
import { runningJobFor } from './drawer-jobs.ts';
import { drawer, useDrawer } from './drawer-store.ts';
import { maintain } from './maintain.ts';

const SCREEN_STAGE: Readonly<Partial<Record<ProjectScreen, StageName>>> = { plan: 'PLAN', script: 'SCRIPT', scenes: 'SCENES' };

/** 상단바. 뼈대는 세 플랫폼이 같다(packages/ui 의 `topbar/`). 탭은 보드와, 프로젝트 안이면 단계마다 하나다. 단축키는 App 이 받는다. */
export function TopBar({ route, project }: { readonly route: ScreenRoute; readonly project: ProjectSummary | null }) {
  const projectId = projectIdOf(route);
  const theme = useTheme();
  const jobs = useActiveJobs();
  const board: TopTab = { id: 'board', label: '보드', href: '/', icon: SCREEN_ICONS.board(), key: '1' };
  const screens = projectId === null ? [] : tabScreens(route, project).map((screen) => projectTab(screen, projectId, project));
  return (
    <Bar
      name="Video Agent"
      subtitle="유튜브 영상 기획"
      home="/"
      logo={<Logo />}
      tabs={[board, ...screens]}
      active={route.screen}
      onLink={onLink}
      switcher={<Switcher page={screenPath(route)} />}
      lead={
        project === null ? null : (
          <span className="pname" title={project.name}>
            {project.name}
          </span>
        )
      }
      work={<QueueButton jobs={jobs.data ?? []} projectId={projectId} />}
      alert={<Live />}
      tools={
        <>
          <Version />
          <Inbox signal={jobs.data} />
        </>
      }
      maintain={<MaintainButton maintain={maintain} />}
      theme={theme}
      onTheme={toggleTheme}
    />
  );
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

/** 강의 영상 탭은 강의 프로젝트에만 둔다. 다른 분류여도 그 화면을 열었으면 어디인지 보이게 둔다. */
function tabScreens(route: ScreenRoute, project: ProjectSummary | null): readonly ProjectScreen[] {
  return project?.category === 'LECTURE' || route.screen === 'lecture' ? [...TAB_SCREENS, 'lecture'] : TAB_SCREENS;
}

function projectTab(screen: ProjectScreen, projectId: number, project: ProjectSummary | null): TopTab {
  return {
    id: screen,
    label: PROJECT_SCREEN_LABELS[screen],
    href: screenPath({ screen, projectId }),
    icon: SCREEN_ICONS[screen](),
    // 탭이 아닌 마무리(Alt+6)도 세어, 강의 영상은 늘 Alt+7 이다(App 의 단축키와 같은 차례)
    key: String(PROJECT_SCREENS.indexOf(screen) + 2),
    mark: screen === 'lecture' ? undefined : <span className={`st ${dotOf(screen, project)}`} aria-hidden />,
  };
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

/** 탭의 단계 점: 끝(ok) · 검토 대기(wait) · 도는 중(run) · 낡음/실패(err). */
function dotOf(screen: ProjectScreen, p: ProjectSummary | null): string {
  if (p === null) {
    return '';
  }
  if (screen === 'materials') {
    const m = p.materials;
    if (m.analyzing > 0) {
      return 'run';
    }
    if (m.failed > 0) {
      return 'err';
    }
    return m.total > 0 && m.done === m.total ? 'ok' : '';
  }
  const stage = SCREEN_STAGE[screen];
  if (stage === undefined) {
    return '';
  }
  if (p.activeJob !== null && p.activeJob.kind === stage) {
    return 'run';
  }
  const s = p.stages[stage];
  if (s === null) {
    return '';
  }
  return s.status === 'APPROVED' ? 'ok' : s.status === 'DRAFT' ? 'wait' : s.status === 'STALE' ? 'err' : '';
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
