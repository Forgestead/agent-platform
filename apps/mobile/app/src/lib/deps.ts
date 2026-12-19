import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import type { ClientDeps } from './hub-client';

/** 앱이 쓰는 실제 의존(시험은 `ClientDeps` 를 직접 만든다) */
export const appDeps: ClientDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  random: (n) => Crypto.getRandomBytes(n),
};

export function deviceOs(): 'ios' | 'android' | 'other' {
  return Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'other';
}
