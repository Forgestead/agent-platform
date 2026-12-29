import '@forgestead/ui/styles/base.css';
import '@forgestead/ui/styles/topbar.css';
import './styles/ui.css';
import './styles/video.css';
import '@forgestead/ui/styles/platform-switch.css';
import '@forgestead/ui/styles/settings.css';
import '@forgestead/ui/styles/send.css';
import '@forgestead/ui/styles/maintain.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { startEvents } from './lib/events.ts';
import { App } from './shell/App.tsx';

/** 화면 앱 진입점. 기본 꼴은 `packages/ui` 의 `base.css`, 색 토큰과 영상의 꼴은 `styles/ui.css`, 영상 화면은 `styles/video.css`. */
const root = document.getElementById('root');
if (root !== null) {
  startEvents();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
