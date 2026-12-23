import { MaintainDialog } from '@forgestead/ui/maintain/Maintain.tsx';
import { altShortcutKey } from '@forgestead/ui/shortcuts.ts';
import { toggleInbox } from '@forgestead/ui/topbar/NoticeBell.tsx';
import { type ComponentType, useEffect, useState } from 'react';

import { onLive, onReconnect, startLive } from '../lib/events.ts';
import { flash } from '../lib/flash.ts';
import { titleWithUnseen } from '../lib/job-notice.ts';
import { notices } from '../lib/notices.ts';
import { VisibleContext } from '../lib/resource.ts';
import { navigate, type TabId, TABS, useRoute } from '../lib/router.ts';
import { app, useApp, useProject } from '../lib/store.ts';
import { toggleTheme } from '../lib/theme.ts';
import { Chat } from '../screens/chat/Chat.tsx';
import { Experiments } from '../screens/experiments/Experiments.tsx';
import { Lab } from '../screens/lab/Lab.tsx';
import { Literature } from '../screens/literature/Literature.tsx';
import { Overview } from '../screens/overview/Overview.tsx';
import { ResearchMdDialog } from '../screens/overview/ResearchMdDialog.tsx';
import { Guard } from '../ui/Guard.tsx';
import { Folder, Logo, Plus, Warn } from '../ui/icons.tsx';
import { ConfirmHost } from '../ui/Modal.tsx';
import { Toasts } from '../ui/toast.tsx';
import { openDialog } from './dialogs.ts';
import { alertOnLive, startAlerts, syncAlerts, useUnseen } from './job-alerts.ts';
import { JobDrawer } from './JobDrawer.tsx';
import { maintain } from './maintain.ts';
import { ProjectDialogs } from './ProjectDialogs.tsx';
import { TopBar } from './TopBar.tsx';

export interface ScreenProps {
  readonly projectId: number;
}

const SCREENS: Readonly<Record<TabId, ComponentType<ScreenProps>>> = {
  overview: Overview,
  literature: Literature,
  experiments: Experiments,
  chat: Chat,
  lab: Lab,
};

/**
 * 단축키: Alt+1~5 탭, Alt+T 테마, Alt+J 작업 줄, Alt+N 알림, Alt+M 플랫폼 관리. macOS 는 Option. 판별은 함께 쓰는 규칙(`altShortcutKey`)으로 하고,
 * 단축키를 실제로 실행할 때만 기본 동작을 막는다(입력 칸 안에서 Option+글쇠가 글자를 치면 단축키가 아니다).
 */
function onKeyDown(e: KeyboardEvent): void {
  const key = altShortcutKey(e);
  if (key === null) {
    return;
  }
  const tab = /^[1-9]$/.test(key) ? TABS.find((t) => t.key === Number(key)) : undefined;
  if (tab !== undefined) {
    if (app.snapshot().projects?.length) {
      e.preventDefault();
      navigate(tab.path);
    }
  } else if (key === 't') {
    e.preventDefault();
    toggleTheme();
  } else if (key === 'j') {
    e.preventDefault();
    app.setDrawer(!app.snapshot().drawerOpen);
  } else if (key === 'n') {
    e.preventDefault();
    toggleInbox(notices);
  } else if (key === 'm') {
    e.preventDefault();
    maintain.toggle();
  }
}

export function App() {
  const route = useRoute();
  const projects = useApp((s) => s.projects);
  const projectsError = useApp((s) => s.projectsError);
  const project = useProject();
  const unseen = useUnseen();
  const [visited, setVisited] = useState<ReadonlySet<TabId>>(() => new Set([route.tab]));

  useEffect(() => {
    setVisited((v) => (v.has(route.tab) ? v : new Set([...v, route.tab])));
  }, [route.tab]);

  useEffect(() => {
    void app.loadSystem();
    void app.loadProjects();
    void app.loadActive();
    const stop = startLive();
    const offLive = onLive((m) => {
      alertOnLive(m);
      app.onLive(m);
      if (m.type === 'record' && m.projectId === app.snapshot().projectId) {
        flash(m.kind, m.id);
      }
    });
    const offReconnect = onReconnect(() => {
      void app.loadSystem();
      void app.loadProjects();
      // 끊긴 사이 바뀐 작업 상태(QUEUED 에서 RUNNING 이 된 긴 실험 등)로 끝 알림의 판단을 맞춘다
      void app.loadActive().then((ok) => ok && syncAlerts());
    });
    // 실시간 알림을 놓쳐도 작업 줄 숫자가 오래 틀리지 않게
    const timer = setInterval(() => void app.loadActive(), 30_000);
    document.addEventListener('keydown', onKeyDown);
    const stopAlerts = startAlerts();
    const stopMaintain = maintain.start();
    return () => {
      stop();
      stopAlerts();
      stopMaintain();
      offLive();
      offReconnect();
      clearInterval(timer);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    const tab = TABS.find((t) => t.id === route.tab)?.label ?? '';
    document.title = titleWithUnseen(project === null ? 'Research Agent' : `${tab} · ${project.name} · Research Agent`, unseen);
  }, [route.tab, project, unseen]);

  const hasProject = project !== null;
  return (
    <>
      <div className="app">
        <Guard name="상단바">
          <TopBar active={route.tab} hasProject={hasProject} />
        </Guard>
        <main className="main" id="main">
          {projects === null ? (
            projectsError === null ? (
              <div className="boot" aria-busy="true">
                <span className="spin" /> 불러오는 중…
              </div>
            ) : (
              <div className="wrap">
                <div className="callout err" role="alert">
                  <span className="ic">
                    <Warn />
                  </span>
                  <span>
                    프로젝트 목록을 불러오지 못했습니다: {projectsError}{' '}
                    <button type="button" className="btn xs" onClick={() => void app.loadProjects()}>
                      새로고침
                    </button>
                  </span>
                </div>
              </div>
            )
          ) : project === null ? (
            <NoProject />
          ) : (
            <>
              {project.missing ? <MissingBanner root={project.root} /> : null}
              {TABS.filter((t) => visited.has(t.id)).map((t) => {
                const Screen = SCREENS[t.id];
                const shown = route.tab === t.id;
                return (
                  <div key={t.id} className="screen" hidden={!shown}>
                    <VisibleContext.Provider value={shown}>
                      <Guard name={`${t.label} 화면`} resetKey={project.id}>
                        <Screen projectId={project.id} />
                      </Guard>
                    </VisibleContext.Provider>
                  </div>
                );
              })}
            </>
          )}
        </main>
      </div>
      <JobDrawer />
      <ProjectDialogs />
      {project === null ? null : <ResearchMdDialog project={project} />}
      <MaintainDialog maintain={maintain} />
      <ConfirmHost />
      <Toasts />
    </>
  );
}

/** 프로젝트가 하나도 없을 때(첫 실행): 전체 화면 안내 + 등록 창 열기. */
function NoProject() {
  return (
    <div className="welcome">
      <div className="welcome-card card">
        <div className="welcome-logo">
          <Logo size={30} />
        </div>
        <h1>연구 폴더를 등록하세요</h1>
        <p>
          Research Agent는 연구 폴더 하나를 <b>프로젝트</b>로 삼아 참고 문헌을 분석하고, 내 연구와 비교하고, 문헌을 찾아 주고, 실험을
          계획·실행해 결과를 기록합니다. 기록은 표·카드·차트로 한눈에 보입니다.
        </p>
        <ol className="welcome-steps">
          <li>
            <b>폴더 등록</b> 이 PC의 연구 폴더 경로를 입력합니다. Claude가 폴더를 읽고 연구 개요(<code>RESEARCH.md</code>) 초안을 쓰게 할 수
            있습니다.
          </li>
          <li>
            <b>참고 문헌 넣기</b> PDF를 올리거나 <code>references/</code> 폴더에 넣으면 논문마다 분석해 서재 표에 채웁니다.
          </li>
          <li>
            <b>비교·검색·실험</b> 내 연구와 비교하고, 키워드로 문헌을 찾고, 실험 계획을 승인하면 실행해 지표와 결론을 남깁니다.
          </li>
        </ol>
        <button type="button" className="btn primary" onClick={() => openDialog('new-project')} data-autofocus>
          <Plus size={15} /> 프로젝트 등록
        </button>
      </div>
    </div>
  );
}

/** 프로젝트 폴더가 없어졌을 때 화면 위 경고 띠. */
function MissingBanner({ root }: { readonly root: string }) {
  return (
    <div className="missing-band" role="alert">
      <Folder size={15} />
      <span>
        <b>프로젝트 폴더를 찾을 수 없습니다:</b> <code>{root}</code>. 폴더를 옮기거나 삭제했다면 PDF 올리기, 실험, 대화 같은 작업이
        실패합니다. 원래 자리로 되돌리거나, 등록을 해제하고 새 경로로 다시 등록하세요.
      </span>
      <button type="button" className="btn xs" onClick={() => openDialog('project-settings')}>
        프로젝트 설정
      </button>
    </div>
  );
}
