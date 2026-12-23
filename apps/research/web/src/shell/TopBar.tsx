import { appUrl, inShell } from '@forgestead/contract/base.ts';
import { MaintainButton } from '@forgestead/ui/maintain/MaintainButton.tsx';
import { useMaintain } from '@forgestead/ui/maintain/store.ts';
import { PlatformSwitcher } from '@forgestead/ui/PlatformSwitcher.tsx';
import type { ReactNode } from 'react';

import { api } from '../lib/api.ts';
import { useLiveState } from '../lib/events.ts';
import { clock } from '../lib/format.ts';
import { runningText } from '../lib/job-notice.ts';
import { navigate, type TabId, TABS } from '../lib/router.ts';
import { app, useApp } from '../lib/store.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { AppLink } from '../ui/bits.tsx';
import { Book, Chat, Clock, Flask, Gauge, Layers, Logo, Moon, Queue, Sun } from '../ui/icons.tsx';
import { useDialog } from './dialogs.ts';
import { maintain } from './maintain.ts';
import { ProjectPicker } from './ProjectPicker.tsx';

const TAB_ICONS: Readonly<Record<TabId, () => ReactNode>> = {
  overview: () => <Gauge />,
  literature: () => <Book />,
  experiments: () => <Flask />,
  chat: () => <Chat />,
  lab: () => <Layers size={14} />,
};

/** 상단바: 앱 이름, 플랫폼 전환, 프로젝트 고르기, 탭 다섯 개, 연결 상태, 버전, 작업 줄 단추, 플랫폼 관리, 테마. 단축키는 App 이 받는다. */
export function TopBar({ active, hasProject }: { readonly active: TabId; readonly hasProject: boolean }) {
  return (
    <header className="top">
      <AppLink href="/" className="brand" title="Research Agent: 현황으로">
        <span className="logo">
          <Logo />
        </span>
        <span className="brand-t">
          <span className="t">Research Agent</span>
          <span className="s">연구 자동화</span>
        </span>
      </AppLink>
      {inShell ? null : <Switcher active={active} />}
      <ProjectPicker />
      {hasProject ? (
        <nav className="nav" aria-label="화면">
          {TABS.map((t) => (
            <a
              key={t.id}
              href={appUrl(t.path)}
              aria-current={active === t.id ? 'page' : undefined}
              className={active === t.id ? 'on' : ''}
              title={`${t.label} (Alt+${t.key})`}
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) {
                  return;
                }
                e.preventDefault();
                navigate(t.path);
              }}
            >
              {TAB_ICONS[t.id]()}
              <span className="nl">{t.label}</span>
              <span className="k" aria-hidden="true">
                Alt+{t.key}
              </span>
            </a>
          ))}
        </nav>
      ) : null}
      <div className="right">
        <LiveChip />
        <Version />
        <QueueButton />
        <MaintainButton maintain={maintain} />
        <ThemeButton />
      </div>
    </header>
  );
}

/** 플랫폼 전환. 작업 줄 서랍이나 창이 열리면 닫힌다. */
function Switcher({ active }: { readonly active: TabId }) {
  const drawerOpen = useApp((s) => s.drawerOpen);
  const dialog = useDialog();
  const maintainOpen = useMaintain(maintain).open;
  return (
    <PlatformSwitcher self="research" platforms={api.platforms} page={active} covered={drawerOpen || dialog !== null || maintainOpen} />
  );
}

/** 버전(dev, video 와 같은 자리: 상단 오른쪽). 상태 API 를 읽기 전에는 비운다. */
function Version() {
  const system = useApp((s) => s.system);
  if (system === null) {
    return null;
  }
  const model = system.model ?? 'Claude Code 기본 모델';
  return (
    <span className="ver" title={`Research Agent ${system.version}, 모델: ${model}`}>
      v{system.version}
    </span>
  );
}

/** 실시간 연결이 끊겼을 때만 보인다. */
function LiveChip() {
  const st = useLiveState();
  if (st === 'on') {
    return null;
  }
  return (
    <span className="chip warn live-chip" role="status" title="실시간 알림 연결 상태. 다시 붙으면 화면을 새로 읽습니다.">
      <span className="dot pulse" />
      <span>{st === 'retry' ? '다시 연결 중…' : '연결 중…'}</span>
    </span>
  );
}

/**
 * 작업 줄 단추: 도는 것·줄 선 것 수. 넓은 화면(1200px 이상)에서는 도는 작업의 종류와 제목을 말줄임으로 적는다.
 * 사용량 한도로 멈췄으면 표시. 누르면 오른쪽 서랍.
 */
function QueueButton() {
  const jobs = useApp((s) => s.activeJobs);
  const queue = useApp((s) => s.queue);
  const running = jobs.filter((j) => j.status === 'RUNNING').length || (queue.running === null ? 0 : 1);
  const queued = Math.max(queue.queued, jobs.filter((j) => j.status === 'QUEUED').length);
  const paused = queue.pausedUntil !== null && queue.pausedUntil > Date.now();
  const until = paused && queue.pausedUntil !== null ? clock(queue.pausedUntil) : '';
  // 넓은 화면에서는 「1 도는 중」 대신 무엇이 도는지(종류와 제목)를 적는다
  const now = paused ? null : runningText(jobs);
  const label = paused
    ? `작업 줄 멈춤(사용량 한도, ${until} 쯤 다시 돎), 대기 ${queued}개`
    : running + queued === 0
      ? '도는 작업 없음'
      : `도는 작업 ${running}개${now === null ? '' : `(${now.title === '' ? now.label : `${now.label}: ${now.title}`})`}, 줄 선 작업 ${queued}개`;
  return (
    <button
      type="button"
      className={`qbtn${running > 0 && !paused ? ' run' : ''}${paused ? ' paused' : ''}`}
      onClick={() => app.setDrawer(true)}
      aria-label={`작업 줄 열기: ${label}`}
      title={`${label} (Alt+J)`}
    >
      {paused ? <Clock size={14} /> : running > 0 ? <span className="spin" aria-hidden="true" /> : <Queue size={14} />}
      {paused ? (
        <span className="qt">
          <b>멈춤</b> {until} 까지
          <span className="qsep" aria-hidden="true" />
          <b>{queued}</b> 대기
        </span>
      ) : (
        <span className={`qt${now === null ? '' : ' has-now'}`}>
          {now === null ? null : (
            <span className="qnow">
              <b>{now.label}</b>
              {now.title !== '' && <span className="qnow-t">{now.title}</span>}
            </span>
          )}
          <span className="qcount">
            <b>{running}</b> 도는 중
          </span>
          <span className="qsep" aria-hidden="true" />
          <b>{queued}</b> 대기
        </span>
      )}
    </button>
  );
}

function ThemeButton() {
  const theme = useTheme();
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={toggleTheme}
      aria-label={theme === 'dark' ? '밝은 테마로' : '어두운 테마로'}
      title="테마 전환 (Alt+T)"
    >
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}
