import type { ComponentType } from 'react';

import { Agent } from '../screens/agent/Agent.tsx';
import { Home } from '../screens/home/Home.tsx';
import { Plan } from '../screens/plan/Plan.tsx';
import { Research } from '../screens/research/Research.tsx';
import { Settings } from '../screens/settings/Settings.tsx';
import { Workspace } from '../screens/workspace/Workspace.tsx';

/**
 * 화면의 내용(화면 id → 컴포넌트). `server/src/api/screens.ts` 의 `SCREENS` 에 있는 화면이 모두 여기와 `SUBTITLES`,
 * 탭 아이콘(`ui/icons.tsx` 의 `TAB_ICONS`)에 있어야 한다(`test/screens.test.ts` 가 확인한다).
 */
export interface ScreenProps {
  /** 주소의 `#…`(없으면 '') */
  readonly hash: string;
}

export const SCREEN_VIEWS: Readonly<Record<string, ComponentType<ScreenProps>>> = {
  home: Home,
  plan: Plan,
  agent: Agent,
  research: Research,
  workspace: Workspace,
  settings: Settings,
};

/** 상단바 브랜드 아래 작은 글 */
export const SUBTITLES: Readonly<Record<string, string>> = {
  home: '현황',
  plan: '계획 · 목표를 이슈로',
  agent: '이슈',
  research: '계획 · 조사',
  workspace: '작업 공간',
  settings: '설정',
};
