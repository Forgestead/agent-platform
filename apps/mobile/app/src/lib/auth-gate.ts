/**
 * 확인 답 앞의 본인 확인(생체 인증, 안 되면 기기 암호) 판단. 네이티브 호출은 `biometric.ts` 가 하고, 판단은 여기서 한다(시험).
 * 숫자는 expo-local-authentication 의 `SecurityLevel`(0 없음, 1 암호, 2 약한 생체, 3 강한 생체)이다.
 */

export const LEVEL_NONE = 0;

export type GateResult = { readonly ok: true } | { readonly ok: false; readonly message: string | null };

/** 기기에 잠금이 하나도 없으면 막는다. 잠금이 없는 폰은 누구나 열어 답할 수 있다. */
export function gateBlocked(level: number): string | null {
  return level <= LEVEL_NONE ? '이 기기에 화면 잠금(암호나 생체 인증)을 먼저 설정하세요. 잠금이 없으면 확인에 답할 수 없습니다.' : null;
}

/**
 * 인증 실패의 안내. 사람이나 시스템이 취소했으면 말없이 둔다(null).
 * 오류 이름은 expo-local-authentication 의 `LocalAuthenticationError` 다.
 */
export function gateFailure(error: string): string | null {
  switch (error) {
    case 'user_cancel':
    case 'system_cancel':
    case 'app_cancel':
      return null;
    case 'lockout':
      return '인증을 너무 많이 틀려 잠겼습니다. 기기 잠금을 풀고 다시 하세요.';
    case 'not_enrolled':
    case 'passcode_not_set':
      return gateBlocked(LEVEL_NONE);
    case 'not_available':
      return '이 기기에서 본인 확인을 쓸 수 없습니다.';
    default:
      return '본인 확인에 실패했습니다.';
  }
}
