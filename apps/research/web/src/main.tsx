import './styles/ui.css';
import './styles/shell.css';
import './styles/screens.css';
import './styles/chart.css';
import './styles/lab.css';
import '@forgestead/ui/styles/platform-switch.css';
import '@forgestead/ui/styles/maintain.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './shell/App.tsx';

/** 화면 앱 진입점. 공통 디자인은 `styles/ui.css`, 상단바·서랍·창은 `shell.css`, 화면은 `screens.css`, 차트는 `chart.css`, 연구실은 `lab.css`,
 * 플랫폼 전환 메뉴와 플랫폼 관리 창은 `@forgestead/ui`. */
const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
