import type { DeviceOverview, DevicePlatform, HubPlatformId, PairStatus } from '@api/mobile.ts';
import { createContext, useContext } from 'react';

import type { HubClient } from '../lib/hub.ts';

export interface AppState {
  readonly hub: HubClient;
  readonly status: PairStatus | null;
  /** 이 PC 에 있는 플랫폼. 아직 읽지 못했으면 null */
  readonly platforms: readonly DevicePlatform[] | null;
  /** 확인할 일의 수, 사용량, 버전. 아직 읽지 못했으면 null */
  readonly overview: DeviceOverview | null;
  readonly reload: () => Promise<void>;
  /** 확인할 일을 다시 읽는다(무엇을 정한 뒤) */
  readonly refresh: () => void;
  /** 이 폰의 등록을 지우고 등록 화면으로 돌아간다 */
  readonly forget: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (state === null) {
    throw new Error('AppContext 밖에서 불렀습니다.');
  }
  return state;
}

/** 단추가 요청을 보낸 뒤에 부른다. 홈과 아래 막대의 수가 바로 맞는다 */
export const useRefresh = (): (() => void) => useApp().refresh;

export const useHub = (): HubClient => useApp().hub;

export const PLATFORM_NAMES: Readonly<Record<HubPlatformId, string>> = { dev: '개발', research: '연구', video: '영상' };
