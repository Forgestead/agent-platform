import { PROJECT_SCREENS } from '@api/screens.ts';
import type { ProjectDetail } from '@api/types.ts';
import { useEffect } from 'react';

import { api } from '../lib/api.ts';
import { go, onLink, useRoute } from '../lib/router.ts';
import { toggleTheme } from '../lib/theme.ts';
import { aboutProject, useLoad } from '../lib/use-load.ts';
import { ConfirmHost } from '../ui/confirm.tsx';
import { Alert } from '../ui/icons.tsx';
import { TipHost } from '../ui/tip.tsx';
import { Toasts } from '../ui/toast.tsx';
import { Board } from '../screens/board/Board.tsx';
import { Materials } from '../screens/materials/Materials.tsx';
import { StageScreen } from '../review/StageScreen.tsx';
import { drawer } from './drawer-store.ts';
import { JobDrawer } from './JobDrawer.tsx';
import { TopBar } from './TopBar.tsx';

/** 셸: 상단바 + 줄 멈춤 띠 + 화면 + 활동 서랍. 프로젝트 화면이면 프로젝트(자료·설명 포함)를 여기서 한 번 읽어 화면에 넘긴다. */
export function App() {
  const route = useRoute();
  const projectId = route.screen === 'board' ? null : route.projectId;
  const project = useLoad<ProjectDetail | null>(
    `project:${projectId ?? 'none'}`,
    () => (projectId === null ? Promise.resolve(null) : api.project(projectId)),
    projectId === null ? () => false : aboutProject(projectId),
  );

  // 단축키(research 와 같다): Alt+1~5 탭, Alt+J 작업과 활동 서랍, Alt+T 테마.
  // macOS 의 Option+글쇠는 다른 글자를 내므로 `e.key` 가 아니라 `e.code` 로 본다.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.code === 'KeyJ') {
        e.preventDefault();
        drawer.toggle();
        return;
      }
      if (e.code === 'KeyT') {
        e.preventDefault();
        toggleTheme();
        return;
      }
      const n = Number(e.code.replace('Digit', ''));
      if (n === 1) {
        e.preventDefault();
        go({ screen: 'board' });
      } else if (projectId !== null && n >= 2 && n <= 5) {
        e.preventDefault();
        go({ screen: PROJECT_SCREENS[n - 2]!, projectId });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [projectId]);

  useEffect(() => {
    const name = project.data?.project.name;
    document.title = name === undefined ? 'Video Agent' : `${name} - Video Agent`;
  }, [project.data?.project.name]);

  return (
    <div className="app">
      <TopBar route={route} project={project.data?.project ?? null} />
      <PauseBanner />
      <main className="wrap">
        {route.screen === 'board' ? (
          <Board />
        ) : project.error !== null && project.data === null ? (
          <div className="card empty">
            <b>프로젝트를 열지 못했습니다</b>
            <span>{project.error}</span>
            <a className="btn" href="/" onClick={onLink}>
              보드로
            </a>
          </div>
        ) : project.data === null ? (
          <div className="card">
            <div className="skel" style={{ width: '40%' }} />
          </div>
        ) : route.screen === 'materials' ? (
          <Materials detail={project.data} />
        ) : (
          <StageScreen key={`${route.projectId}:${route.screen}`} detail={project.data} screen={route.screen} />
        )}
      </main>
      <JobDrawer projectId={projectId} />
      <Toasts />
      <ConfirmHost />
      <TipHost />
    </div>
  );
}

/** 사용량 한도로 작업 줄이 멈췄으면 풀리는 시각과 함께 알린다. */
function PauseBanner() {
  const status = useLoad('status', () => api.status(), (e) => e.type === 'queue');
  const q = status.data?.queue;
  if (q === undefined || q.pausedUntil === null) return null;
  return (
    <div className="pause">
      <Alert />
      <span>
        작업 줄이 멈췄습니다: {q.pauseReason ?? '사용량 한도'} · {new Date(q.pausedUntil).toLocaleString('ko-KR')} 에 다시 돕니다.
      </span>
    </div>
  );
}
