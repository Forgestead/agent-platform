import './styles/ui.css';
import './styles/video.css';
import '@forgestead/ui/styles/platform-switch.css';
import '@forgestead/ui/styles/maintain.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { startEvents } from './lib/events.ts';
import { App } from './shell/App.tsx';

/** 화면 앱 진입점. 공통 모양은 `styles/ui.css`(dev-agent 에서 옮김), 영상 화면은 `styles/video.css`. */
const root = document.getElementById('root');
if (root !== null) {
  startEvents();
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
