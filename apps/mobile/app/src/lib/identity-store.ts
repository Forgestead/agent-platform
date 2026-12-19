import * as SecureStore from 'expo-secure-store';
import type { Identity } from './hub-client';
import { deviceKeyOf, fromBase64Url, toBase64Url } from './signing';

/**
 * 페어링 정보를 기기의 보안 저장소(iOS 키체인, Android Keystore)에 둔다. 이 기기에서만, 잠금을 푼 동안만 읽힌다.
 * 비밀 열쇠는 백업으로 다른 기기에 옮겨 가지 않는다(THIS_DEVICE_ONLY).
 */
const KEY = 'forgestead.identity.v1';
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

interface Stored {
  readonly hub: string;
  readonly deviceId: string;
  readonly secretKey: string;
}

export async function loadIdentity(): Promise<Identity | null> {
  const text = await SecureStore.getItemAsync(KEY, OPTIONS);
  if (text === null) {
    return null;
  }
  try {
    const s = JSON.parse(text) as Stored;
    return { hub: s.hub, deviceId: s.deviceId, key: deviceKeyOf(fromBase64Url(s.secretKey)) };
  } catch {
    return null;
  }
}

export async function saveIdentity(id: Identity): Promise<void> {
  const s: Stored = { hub: id.hub, deviceId: id.deviceId, secretKey: toBase64Url(id.key.secretKey) };
  await SecureStore.setItemAsync(KEY, JSON.stringify(s), OPTIONS);
}

export async function clearIdentity(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY, OPTIONS);
}
