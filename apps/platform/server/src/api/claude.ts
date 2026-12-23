/**
 * 이 PC 의 Claude Code. 플랫폼들이 이것 하나를 함께 쓴다.
 * `unknown`: 설치되어 있지만 로그인했는지 알아내지 못했다(로그인 상태를 알려 주지 않는 옛 버전).
 */
export type ClaudeState = 'connected' | 'signed-out' | 'missing' | 'unknown';

/** `GET /api/claude` */
export interface ClaudeView {
  readonly state: ClaudeState;
  readonly version: string | null;
  readonly path: string | null;
  /** 무엇으로 로그인했는지(`Claude Max`, `API key`). 계정 이름이나 이메일은 싣지 않는다. */
  readonly account: string | null;
  /** 확인한 때(epoch 밀리초) */
  readonly checkedAt: number;
}
