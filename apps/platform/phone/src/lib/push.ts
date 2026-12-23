import type { HubClient } from './hub.ts';
import { fromBase64Url } from './signing.ts';

/** 이 브라우저에서 알림을 켤 수 있는가. 이유가 있으면 그 글, 되면 null */
export function pushBlocked(): string | null {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return isIos() && !isInstalled()
      ? 'iPhone은 홈 화면에 추가한 앱에서만 알림을 받습니다. Safari의 공유 메뉴에서 「홈 화면에 추가」를 누르세요.'
      : '이 브라우저는 알림을 받지 못합니다.';
  }
  return Notification.permission === 'denied'
    ? '모바일 설정에서 이 앱의 알림이 꺼져 있습니다. 모바일 설정에서 켠 뒤 다시 시도하세요.'
    : null;
}

/** 알림을 켠다. 단추를 누른 흐름에서 바로 불러야 권한 창이 뜬다. */
export async function enablePush(hub: HubClient, publicKey: string): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') {
    throw new Error('알림을 허용하지 않았습니다.');
  }
  const reg = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: fromBase64Url(publicKey) };
  let sub: PushSubscription;
  try {
    sub = await reg.pushManager.subscribe(options);
  } catch {
    // 허브의 열쇠가 바뀌었으면 옛 구독을 지우고 다시 만든다
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    sub = await reg.pushManager.subscribe(options);
  }
  await hub.setPush(sub.toJSON());
}

export async function disablePush(hub: HubClient): Promise<void> {
  await hub.clearPush();
  const reg = await navigator.serviceWorker.getRegistration();
  await (await reg?.pushManager.getSubscription())?.unsubscribe();
}

export function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isInstalled(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}
