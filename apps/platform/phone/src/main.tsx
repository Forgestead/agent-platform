import './styles/theme.css';
import './styles/frame.css';
import './styles/parts.css';
import './styles/forms.css';
import './styles/talk.css';
import './styles/overlay.css';
import './styles/decide.css';
import '@forgestead/ui/styles/design.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './App.tsx';
import { go } from './lib/route.ts';
import { startTheme } from './lib/theme.ts';

startTheme();

// 자판이 올라오면 iOS 는 화면 크기를 바꾸지 않고 자판으로 덮는다. 보이는 높이를 재서 입력칸이 자판 위에 오게 한다
const fit = (): void => {
  const height = window.visualViewport?.height ?? window.innerHeight;
  const root = document.documentElement;
  root.style.setProperty('--height', `${height}px`);
  root.toggleAttribute('data-keyboard', height < window.innerHeight * 0.75);
  window.scrollTo(0, 0);
};
window.visualViewport?.addEventListener('resize', fit);
window.addEventListener('resize', fit);
fit();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('/sw.js');
  // 알림을 누르면 서비스 워커가 열 화면을 알린다
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ type?: string; hash?: string }>) => {
    if (e.data?.type === 'open' && e.data.hash?.startsWith('#/') === true) {
      go(e.data.hash);
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
