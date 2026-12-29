import type { YouTubeStatus } from '@api/lecture.ts';

import { api } from './api.ts';
import { type Loaded, useLoad } from './use-load.ts';

/** 유튜브 연결 상태. 연결하거나 끊거나, 서버가 끊긴 것을 알아내면 다시 읽는다. */
export function useYouTube(): Loaded<YouTubeStatus> {
  return useLoad(
    'youtube',
    () => api.youtube(),
    (e) => e.type === 'record' && e.change.what === 'youtube',
  );
}

/** 톱니바퀴와 설정 목록에 표시할 이유. 표시할 것이 없으면 null. */
export function youtubeAlert(status: YouTubeStatus | null): string | null {
  return status?.lost === true ? '유튜브 연결이 끊겼습니다' : null;
}
