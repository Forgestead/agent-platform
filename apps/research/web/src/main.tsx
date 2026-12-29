import '@forgestead/ui/styles/base.css';
import '@forgestead/ui/styles/topbar.css';
import './styles/ui.css';
import './styles/shell.css';
import './styles/screens.css';
import './styles/literature-map.css';
import './styles/chart.css';
import './styles/team.css';
import './styles/study.css';
import './styles/start.css';
import '@forgestead/ui/styles/platform-switch.css';
import '@forgestead/ui/styles/maintain.css';
import '@forgestead/ui/styles/send.css';
import '@forgestead/ui/styles/settings.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './shell/App.tsx';

/** 화면 앱 진입점. 기본 꼴은 `packages/ui` 의 `base.css`, 색 토큰과 연구의 꼴은 `styles/ui.css`, 상단바·서랍·창은 `shell.css`, 화면은 `screens.css`, 문헌의 「한눈에」는 `literature-map.css`, 차트는 `chart.css`, 에이전트의 일(자동 진행, 작업, 연구 파일, 실험)은 `team.css`, 연구 지도와 일지는 `study.css`, 새 연구 시작하기는 `start.css`,
 * 플랫폼 전환 메뉴와 플랫폼 관리 창은 `@forgestead/ui`. */
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
