import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { HubClient } from './hub-client';
import { PUSH_CHANNEL_ID, easProjectId } from './push-route';

/**
 * 확인, 작업 푸시 알림(dev 확인 대기, research 와 video 의 끝난 작업). 토큰은 Expo 푸시 서비스의 것(`ExponentPushToken[…]`)이고 허브에 맡긴다.
 * 허브가 새 알림 거리를 보면 Expo 로 보내고, Expo 가 APNs, FCM 으로 넘긴다. 알림 글에는 건수만 있다.
 * Expo Go 에서는 원격 푸시가 오지 않는다. 개발 빌드나 EAS 빌드에서 쓴다.
 */

/** 앱이 앞에 있을 때도 알림을 보인다. 앱 시작 때 한 번 부른다. */
export function configureNotifications(): void {
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export type PushOutcome = { readonly ok: true } | { readonly ok: false; readonly message: string };

/**
 * 알림을 켠다: 권한을 묻고(`ask`), 토큰을 받아 허브에 맡긴다. `ask` 가 false 면 이미 허락한 때만 토큰을 다시 맡긴다
 * (토큰이 바뀌었을 수 있어 앱을 열 때마다 한다).
 */
export async function enablePush(client: HubClient, ask: boolean): Promise<PushOutcome> {
  if (!Device.isDevice) {
    return { ok: false, message: '푸시 알림은 실제 기기에서만 받습니다.' };
  }
  const projectId = easProjectId(Constants.expoConfig, Constants.easConfig);
  if (projectId === null) {
    return { ok: false, message: '이 빌드에 EAS 프로젝트 id 가 없습니다. app 폴더에서 eas init 을 한 뒤 다시 빌드하세요.' };
  }
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
      name: '확인과 작업',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && ask && perm.canAskAgain) {
    perm = await Notifications.requestPermissionsAsync();
  }
  if (!perm.granted) {
    return { ok: false, message: '알림 권한이 없습니다. 설정 앱에서 Forgestead 의 알림을 허용하세요.' };
  }
  const token = await Notifications.getExpoPushTokenAsync({ projectId });
  await client.registerPush(token.data);
  return { ok: true };
}

export async function disablePush(client: HubClient): Promise<void> {
  await client.unregisterPush();
}
