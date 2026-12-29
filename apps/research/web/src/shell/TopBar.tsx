import { MaintainButton } from '@forgestead/ui/maintain/MaintainButton.tsx';
import { useMaintain } from '@forgestead/ui/maintain/store.ts';
import { PlatformSwitcher } from '@forgestead/ui/PlatformSwitcher.tsx';
import { SettingsButton } from '@forgestead/ui/settings/SettingsButton.tsx';
import { useNotices } from '@forgestead/ui/topbar/notices.ts';
import { StatusTools } from '@forgestead/ui/topbar/StatusTools.tsx';
import { LiveAlert, TopBar as Bar } from '@forgestead/ui/topbar/TopBar.tsx';
import type { ReactNode } from 'react';

import { api } from '../lib/api.ts';
import { useLiveState } from '../lib/events.ts';
import { clock } from '../lib/format.ts';
import { runningText } from '../lib/job-notice.ts';
import { notices } from '../lib/notices.ts';
import { onLink, type TabId, tabPath, TABS } from '../lib/router.ts';
import { app, openLink, useApp } from '../lib/store.ts';
import { toggleTheme, useTheme } from '../lib/theme.ts';
import { Book, Chat, Clock, Flask, Gauge, Logo, Queue } from '../ui/icons.tsx';
import { useDialog } from './dialogs.ts';
import { maintain } from './maintain.ts';
import { ProjectPicker } from './ProjectPicker.tsx';

const TAB_ICONS: Readonly<Record<string, () => ReactNode>> = {
  overview: () => <Gauge />,
  literature: () => <Book />,
  experiments: () => <Flask />,
  chat: () => <Chat />,
};

const TOP_TABS = TABS.map((t) => ({ id: t.id, label: t.label, href: t.path, icon: TAB_ICONS[t.id]?.(), key: String(t.key) }));

/** 상단바. 뼈대는 세 플랫폼이 같다(packages/ui 의 `topbar/`). 단축키는 App 이 받는다. */
export function TopBar({ active, hasProject }: { readonly active: TabId; readonly hasProject: boolean }) {
  const theme = useTheme();
  return (
    <Bar
      name="Research Agent"
      subtitle="연구 자동화"
      home="/"
      logo={<Logo />}
      tabs={hasProject ? TOP_TABS : []}
      active={active}
      onLink={onLink}
      switcher={<Switcher active={active} />}
      lead={<ProjectPicker />}
      work={<QueueButton />}
      alert={<LiveAlert state={useLiveState()} />}
      tools={
        <>
          <Version />
          <Inbox />
        </>
      }
      maintain={
        <>
          <MaintainButton maintain={maintain} />
          {hasProject ? <SettingsButton href={tabPath('settings')} on={active === 'settings'} shortcut="5" onLink={onLink} /> : null}
        </>
      }
      theme={theme}
      onTheme={toggleTheme}
    />
  );
}

/** 플랫폼 전환. 작업 줄 서랍이나 창이 열리면 닫힌다. */
function Switcher({ active }: { readonly active: TabId }) {
  const drawerOpen = useApp((s) => s.drawerOpen);
  const dialog = useDialog();
  const maintainOpen = useMaintain(maintain).open;
  const noticesOpen = useNotices(notices).open;
  return (
    <PlatformSwitcher
      self="research"
      platforms={api.platforms}
      page={active}
      covered={drawerOpen || dialog !== null || maintainOpen || noticesOpen}
      onOpen={() => notices.setOpen(false)}
    />
  );
}

/** 혼자 띄웠을 때의 사용량과 알림 */
function Inbox() {
  return (
    <StatusTools
      notices={notices}
      signal={useApp((s) => s.activeJobs)}
      hint="완료된 작업과 실패한 요청이 여기에 표시됩니다."
      onOpen={(link) => {
        app.setDrawer(false);
        openLink(link);
      }}
    />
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
    ? `작업 큐 일시 중지(사용량 한도, ${until} 쯤 다시 시작), 대기 ${queued}개`
    : running + queued === 0
      ? '실행 중인 작업 없음'
      : `실행 중인 작업 ${running}개${now === null ? '' : `(${now.title === '' ? now.label : `${now.label}: ${now.title}`})`}, 대기 중인 작업 ${queued}개`;
  return (
    <button
      type="button"
      className={`qbtn${running > 0 && !paused ? ' run' : ''}${paused ? ' paused' : ''}`}
      onClick={() => app.setDrawer(true)}
      aria-label={`작업 큐 열기: ${label}`}
      title={`${label} (Alt+J)`}
    >
      {paused ? <Clock size={14} /> : running > 0 ? <span className="spin" aria-hidden="true" /> : <Queue size={14} />}
      {paused ? (
        <span className="qt">
          <b>멈춤</b>
          <span className="ql">{until}까지</span>
          <span className="qsep" aria-hidden="true" />
          <b>{queued}</b>
          <span className="ql">대기</span>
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
            <b>{running}</b> <span className="ql">실행 중</span>
          </span>
          <span className="qsep" aria-hidden="true" />
          <b>{queued}</b>
          <span className="ql">대기</span>
        </span>
      )}
    </button>
  );
}
