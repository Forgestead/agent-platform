import { PROJECT_SCREEN_LABELS, projectIdOf, type ProjectScreen, screenPath, type ScreenRoute, TAB_SCREENS } from '@api/screens.ts';
import type { StageName } from '@api/stage-data.ts';
import type { ProjectSummary, SystemStatus } from '@api/types.ts';
import { appUrl, inShell } from '@forgestead/contract/base.ts';
import { MaintainButton } from '@forgestead/ui/maintain/MaintainButton.tsx';
import { useMaintain } from '@forgestead/ui/maintain/store.ts';
import { PlatformSwitcher } from '@forgestead/ui/PlatformSwitcher.tsx';
import { useEffect, useState } from 'react';

import { api } from '../lib/api.ts';
import { useLiveState } from '../lib/events.ts';
import { onLink } from '../lib/router.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { useLoad } from '../lib/use-load.ts';
import { Clock, Logo, Moon, Queue, SCREEN_ICONS, Sun } from '../ui/icons.tsx';
import { runningJobFor } from './drawer-jobs.ts';
import { drawer, useDrawer } from './drawer-store.ts';
import { maintain } from './maintain.ts';

const SCREEN_STAGE: Readonly<Partial<Record<ProjectScreen, StageName>>> = { plan: 'PLAN', script: 'SCRIPT', scenes: 'SCENES' };

/**
 * 상단바(dev-agent 상단바의 모양을 옮겼다): 브랜드 · 플랫폼 전환 · 탭(보드, 프로젝트 안이면 자료·기획·대본·장면과 단계 점) ·
 * 실시간 연결 · 버전 · 작업 줄 단추(도는 수, 대기 수, 누르면 활동 서랍) · 플랫폼 관리 · 테마. 단축키는 App 이 받는다.
 */
export function TopBar({ route, project }: { readonly route: ScreenRoute; readonly project: ProjectSummary | null }) {
  const projectId = projectIdOf(route);
  return (
    <header className="top">
      <a className="brand" href={appUrl('/')} onClick={onLink} title="Video Agent — 프로젝트 보드">
        <div className="logo">
          <Logo />
        </div>
        <div>
          <div className="t">Video Agent</div>
          <div className="s">유튜브 영상 기획</div>
        </div>
      </a>
      {inShell ? null : <Switcher page={screenPath(route)} />}
      <nav className="nav" aria-label="화면">
        <a href={appUrl('/')} onClick={onLink} className={route.screen === 'board' ? 'on' : ''} title="프로젝트 보드 (Alt+1)">
          {SCREEN_ICONS.board()}
          <span className="nl">보드</span> <span className="k">Alt+1</span>
        </a>
        {projectId !== null &&
          TAB_SCREENS.map((screen, i) => (
            <a
              key={screen}
              href={appUrl(screenPath({ screen, projectId }))}
              onClick={onLink}
              className={route.screen === screen ? 'on' : ''}
              title={`${PROJECT_SCREEN_LABELS[screen]} (Alt+${i + 2})`}
            >
              {SCREEN_ICONS[screen]()}
              <span className="nl">{PROJECT_SCREEN_LABELS[screen]}</span>
              <span className={`st ${dotOf(screen, project)}`} aria-hidden />
              <span className="k">Alt+{i + 2}</span>
            </a>
          ))}
      </nav>
      {project !== null && (
        <span className="pname" title={project.name}>
          {project.name}
        </span>
      )}
      <div className="right">
        <LiveChip />
        <Version />
        <QueueButton projectId={projectId} />
        <MaintainButton maintain={maintain} />
        <ThemeButton />
      </div>
    </header>
  );
}

/** 플랫폼 전환. 작업과 활동 서랍이나 플랫폼 관리 창이 열리면 닫힌다. */
function Switcher({ page }: { readonly page: string }) {
  const drawerOpen = useDrawer().open;
  const maintainOpen = useMaintain(maintain).open;
  // 서랍은 좁은 화면에서 메뉴를 덮으므로 메뉴를 열 때 닫는다
  return <PlatformSwitcher self="video" platforms={api.platforms} page={page} covered={drawerOpen || maintainOpen} onOpen={drawer.close} />;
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
  const stage = SCREEN_STAGE[screen]!;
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
function QueueButton({ projectId }: { readonly projectId: number | null }) {
  const jobs = useLoad(
    'active-jobs',
    () => api.jobs({ active: true, limit: 200 }),
    (e) => e.type === 'job',
  );
  const status = useLoad(
    'status',
    () => api.status(),
    (e) => e.type === 'queue',
  );
  const d = useDrawer();
  const list = jobs.data ?? [];
  const runningJob = runningJobFor(list, projectId);
  const running = list.filter((j) => j.status === 'RUNNING').length;
  const queued = list.filter((j) => j.status === 'QUEUED').length;
  const pausedUntil = status.data?.queue.pausedUntil ?? null;
  const until = pausedUntil === null ? '' : hourMinute(pausedUntil);
  const label =
    pausedUntil !== null
      ? `작업 줄 멈춤(사용량 한도, ${until} 쯤 다시 돎), 대기 ${queued}개`
      : running + queued === 0
        ? '도는 작업 없음'
        : `도는 작업 ${running}개, 줄 선 작업 ${queued}개`;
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
          <span className="ql"> {until} 까지</span>
          <span className="qsep" />
          <b>{queued}</b>
          <span className="ql"> 대기</span>
        </span>
      ) : (
        <span className="qt" aria-hidden>
          <b>{running}</b>
          <span className="ql"> 도는 중</span>
          <span className="qsep" />
          <b>{queued}</b>
          <span className="ql"> 대기</span>
        </span>
      )}
    </button>
  );
}

function hourMinute(ms: number): string {
  return new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function LiveChip() {
  const st = useLiveState();
  const text = st === 'open' ? '실시간' : st === 'connecting' ? '연결 중' : '끊김';
  return (
    <span className={`chip live ${st === 'open' ? 'on' : ''}`} title={`서버 실시간 이벤트 연결: ${text}`}>
      <span className="dot" />
      <span>{text}</span>
    </span>
  );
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

function ThemeButton() {
  const theme = useTheme();
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={toggleTheme}
      title={`${theme === 'dark' ? '밝은 테마로' : '어두운 테마로'} (Alt+T)`}
      aria-label={theme === 'dark' ? '밝은 테마로' : '어두운 테마로'}
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}
