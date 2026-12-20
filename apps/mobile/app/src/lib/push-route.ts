/** 푸시 알림 처리 중 네이티브가 필요 없는 부분(시험). */

/** 허브가 만드는 Android 알림 채널(허브 `PUSH_CHANNEL_ID` 와 같다) */
export const PUSH_CHANNEL_ID = 'confirm';

export type NotificationRoute = '/confirm' | '/activity?platform=research' | '/activity?platform=video';

/**
 * 알림을 눌렀을 때 열 화면. 허브가 넣은 `data.screen`(dev 확인 대기는 `confirm`, research, video 작업은 `activity` 와
 * `platform`)만 읽고, 모르는 값이면 열지 않는다.
 */
export function notificationScreen(data: unknown): NotificationRoute | null {
  if (typeof data !== 'object' || data === null) {
    return null;
  }
  const d = data as { screen?: unknown; platform?: unknown };
  if (d.screen === 'confirm') {
    return '/confirm';
  }
  if (d.screen === 'activity' && (d.platform === 'research' || d.platform === 'video')) {
    return `/activity?platform=${d.platform}`;
  }
  return null;
}

/** EAS 프로젝트 id(푸시 토큰에 필요). app.json 의 `extra.eas.projectId` 나 EAS 빌드가 넣은 값 */
export function easProjectId(expoConfig: unknown, easConfig: unknown): string | null {
  const fromEas = (easConfig as { projectId?: unknown } | null)?.projectId;
  const fromExtra = (expoConfig as { extra?: { eas?: { projectId?: unknown } } } | null)?.extra?.eas?.projectId;
  const id = typeof fromEas === 'string' && fromEas !== '' ? fromEas : fromExtra;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}
