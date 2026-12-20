import * as Notifications from 'expo-notifications';
import { Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { configureNotifications } from '../lib/push';
import { notificationScreen } from '../lib/push-route';

configureNotifications();

export default function RootLayout() {
  // 알림을 눌러 앱이 열리거나 앞으로 오면 그 화면(dev 확인 대기, research, video 작업)으로 간다. 앱이 꺼져 있다가 열린 때도 마지막 응답으로 온다
  const last = Notifications.useLastNotificationResponse();
  useEffect(() => {
    if (last === undefined || last === null || last.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
      return;
    }
    const screen = notificationScreen(last.notification.request.content.data);
    if (screen !== null) {
      router.push(screen);
      void Notifications.clearLastNotificationResponseAsync();
    }
  }, [last]);

  return (
    <Stack>
      <Stack.Screen name="index" options={{ title: 'Forgestead' }} />
      <Stack.Screen name="pair" options={{ title: '허브에 기기 등록' }} />
      <Stack.Screen name="confirm" options={{ title: '확인 대기' }} />
      <Stack.Screen name="start" options={{ title: '작업 시작' }} />
      <Stack.Screen name="issues" options={{ title: '이슈' }} />
      <Stack.Screen name="activity" options={{ title: '작업' }} />
    </Stack>
  );
}
