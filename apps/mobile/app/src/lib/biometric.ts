import * as LocalAuthentication from 'expo-local-authentication';
import { gateBlocked, gateFailure, type GateResult } from './auth-gate';

/**
 * 본인 확인. Face ID, 지문을 먼저 쓰고, 여러 번 틀리면 기기 암호로 넘어간다(`disableDeviceFallback: false`).
 * 생체가 없고 암호만 있는 기기는 암호로 확인한다.
 */
export async function confirmOwner(promptMessage: string): Promise<GateResult> {
  const blocked = gateBlocked(await LocalAuthentication.getEnrolledLevelAsync());
  if (blocked !== null) {
    return { ok: false, message: blocked };
  }
  const res = await LocalAuthentication.authenticateAsync({
    promptMessage,
    cancelLabel: '취소',
    disableDeviceFallback: false,
  });
  return res.success ? { ok: true } : { ok: false, message: gateFailure(res.error) };
}
