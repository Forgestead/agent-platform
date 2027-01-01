import { flowOf, type Step, steps } from '@api/flow.ts';
import { projectIdOf, screenPath, TOP_SCREENS } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { MaintainDialog } from '@forgestead/ui/maintain/Maintain.tsx';
import { altShortcutKey } from '@forgestead/ui/shortcuts.ts';
import { toggleInbox } from '@forgestead/ui/topbar/NoticeBell.tsx';
import { useEffect, useRef } from 'react';

import { chatPanel, useChatOpen } from '../chat/chat-store.ts';
import { ChatDock } from '../chat/ChatPanel.tsx';
import { api } from '../lib/api.ts';
import { notices } from '../lib/notices.ts';
import { go, onLink, useRoute } from '../lib/router.ts';
import { KEYS, readText, writeText } from '../lib/storage.ts';
import { toggleTheme } from '../lib/theme.ts';
import { aboutProject, useLoad } from '../lib/use-load.ts';
import { workRoute } from '../lib/work-board.ts';
import { StageScreen } from '../review/StageScreen.tsx';
import { Board } from '../screens/board/Board.tsx';
import { Channel } from '../screens/channel/Channel.tsx';
import { Finish } from '../screens/finish/Finish.tsx';
import { Lecture } from '../screens/lecture/Lecture.tsx';
import { Materials } from '../screens/materials/Materials.tsx';
import { Publish } from '../screens/publish/Publish.tsx';
import { Settings } from '../screens/settings/Settings.tsx';
import { ConfirmHost } from '../ui/confirm.tsx';
import { Guard } from '../ui/Guard.tsx';
import { Alert } from '../ui/icons.tsx';
import { TipHost } from '../ui/tip.tsx';
import { toast, Toasts } from '../ui/toast.tsx';
import { drawer } from './drawer-store.ts';
import { JobAlerts, useHeldAlerts } from './JobAlerts.tsx';
import { JobDrawer } from './JobDrawer.tsx';
import { maintain } from './maintain.ts';
import { ProjectDialogHost } from './ProjectDialog.tsx';
import { ProjectHead } from './ProjectHead.tsx';
import { TopBar } from './TopBar.tsx';

/** 셸: 상단바 + 줄 멈춤 띠 + 화면 + 활동 서랍 + 작업 끝 알림. 프로젝트 화면이면 프로젝트(자료·설명 포함)를 여기서 한 번 읽어 화면에 넘긴다. */
export function App() {
  const route = useRoute();
  const projectId = projectIdOf(route);
  const project = useLoad<ProjectDetail | null>(
    `project:${projectId ?? 'none'}`,
    () => (projectId === null ? Promise.resolve(null) : api.project(projectId)),
    projectId === null ? () => false : aboutProject(projectId),
  );

  const summary = project.data?.project ?? null;

  // 상단 탭 「작업 보드」: 프로젝트 안이면 지금 화면, 밖이면 마지막에 보던 프로젝트 화면
  const projects = useLoad(
    'projects',
    () => api.projects(),
    (e) => e.type === 'record' && e.change.what === 'project',
  );
  const path = screenPath(route);
  const work = projectId !== null ? route : workRoute(readText(KEYS.lastWork), projects.data);
  const workRef = useRef(work);
  workRef.current = work;
  const opened = summary !== null && summary.id === projectId;
  useEffect(() => {
    if (opened) {
      writeText(KEYS.lastWork, path);
    }
  }, [opened, path]);

  const stepsRef = useRef<readonly Step[]>([]);
  stepsRef.current = summary !== null && 'projectId' in route ? steps(summary, flowOf(summary, route.screen)) : [];

  // 단축키(research 와 같다): Alt+1~2 프로젝트 목록과 채널, Alt+W 작업 보드, Alt+3 설정, Alt+4 부터 프로젝트의 단계, Alt+J 작업 서랍, Alt+C 채팅, Alt+N 알림, Alt+M 플랫폼 관리, Alt+T 테마. macOS 는 Option.
  // 판별은 함께 쓰는 규칙(`altShortcutKey`)으로 하고, 단축키를 실제로 실행할 때만 기본 동작을 막는다
  // (입력 칸 안에서 Option+글쇠가 글자를 치면 단축키가 아니다).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = altShortcutKey(e);
      // 창(설정, 확인)이 열려 있으면 뒤 화면을 바꾸는 단축키(Alt+숫자, Alt+J, Alt+C)는 넘긴다. 테마는 창 안에서도 바꾼다
      if (key !== null && key !== 't' && document.querySelector('dialog[open]') !== null) {
        return;
      }
      if (key === 'j') {
        e.preventDefault();
        drawer.toggle();
      } else if (key === 'n') {
        e.preventDefault();
        toggleInbox(notices);
      } else if (key === 'm') {
        e.preventDefault();
        void maintain.open();
      } else if (key === 'c' && projectId !== null) {
        e.preventDefault();
        chatPanel.toggle();
      } else if (key === 'w' && workRef.current !== null) {
        e.preventDefault();
        go(workRef.current);
      } else if (key === 't') {
        e.preventDefault();
        toggleTheme();
      } else if (key !== null && key >= '1' && key <= '3') {
        e.preventDefault();
        go({ screen: TOP_SCREENS[Number(key) - 1]! });
      } else if (key !== null && key >= '4' && key <= '9') {
        const step = stepsRef.current[Number(key) - 4];
        if (step !== undefined && projectId !== null) {
          e.preventDefault();
          if (step.lock === null) {
            go({ screen: step.screen, projectId });
          } else {
            toast(step.lock);
          }
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [projectId]);

  useEffect(() => maintain.start(), []);
  const chatOpen = useChatOpen() && projectId !== null;

  // 탭 제목: 프로젝트 이름. 탭이 가려진 동안 끝난 작업이 있으면 앞에 그 수를 단다(`(2) 이름 - Video Agent`)
  const heldAlerts = useHeldAlerts();
  useEffect(() => {
    const name = project.data?.project.name;
    const title = name === undefined ? 'Video Agent' : `${name} - Video Agent`;
    document.title = heldAlerts > 0 ? `(${heldAlerts}) ${title}` : title;
  }, [project.data?.project.name, heldAlerts]);

  // 그리기 오류는 상단바, 화면, 서랍을 따로 막는다. 화면 울타리는 주소가 바뀌면 다시 그린다
  return (
    <div className={`app${projectId === null ? '' : chatOpen ? ' chat-on' : ' chat-off'}`}>
      <Guard name="상단바">
        <TopBar route={route} work={work} />
        <PauseBanner />
      </Guard>
      <main className="wrap">
        {summary !== null && 'projectId' in route && (
          <Guard name="프로젝트 단계">
            <ProjectHead project={summary} screen={route.screen} />
          </Guard>
        )}
        <Guard key={screenPath(route)} name="화면">
          {route.screen === 'board' ? (
            <Board />
          ) : route.screen === 'settings' ? (
            <Settings />
          ) : route.screen === 'channel' ? (
            <Channel />
          ) : project.error !== null && project.data === null ? (
            <div className="card empty">
              <b>프로젝트를 열지 못했습니다</b>
              <span>{project.error}</span>
              <a className="btn" href={appUrl('/')} onClick={onLink}>
                프로젝트 목록으로
              </a>
            </div>
          ) : project.data === null ? (
            <div className="card">
              <div className="skel" style={{ width: '40%' }} />
            </div>
          ) : route.screen === 'materials' ? (
            <Materials detail={project.data} />
          ) : route.screen === 'finish' ? (
            <Finish detail={project.data} />
          ) : route.screen === 'publish' ? (
            <Publish detail={project.data} />
          ) : route.screen === 'topics' || route.screen === 'lecture' || route.screen === 'upload' ? (
            <Lecture detail={project.data} screen={route.screen} />
          ) : route.screen === 'plan' || route.screen === 'script' || route.screen === 'scenes' ? (
            <StageScreen key={`${route.projectId}:${route.screen}`} detail={project.data} screen={route.screen} />
          ) : null}
        </Guard>
      </main>
      {'projectId' in route && project.data !== null && (
        <Guard name="채팅">
          <ChatDock projectId={route.projectId} screen={route.screen} />
        </Guard>
      )}
      <Guard name="작업과 활동 서랍">
        <JobDrawer projectId={projectId} />
      </Guard>
      <JobAlerts route={route} />
      <Toasts />
      <MaintainDialog maintain={maintain} />
      <ConfirmHost />
      <ProjectDialogHost />
      <TipHost />
    </div>
  );
}

/** 사용량 한도로 작업 줄이 멈췄으면 풀리는 시각과 함께, 통합 화면이 자동 작업을 막았으면 그 이유를 알린다. */
function PauseBanner() {
  const status = useLoad(
    'status',
    () => api.status(),
    (e) => e.type === 'queue',
  );
  const q = status.data?.queue;
  const hold = status.data?.hold ?? null;
  if (q === undefined || (q.pausedUntil === null && hold === null)) {
    return null;
  }
  if (q.pausedUntil === null) {
    return (
      <div className="pause">
        <Alert />
        <span>자동으로 이어지는 작업을 시작하지 않습니다. {hold}</span>
      </div>
    );
  }
  return (
    <div className="pause">
      <Alert />
      <span>
        작업 큐가 멈췄습니다: {q.pauseReason ?? '사용량 한도'} · {new Date(q.pausedUntil).toLocaleString('ko-KR')}에 다시 시작됩니다.
      </span>
    </div>
  );
}
