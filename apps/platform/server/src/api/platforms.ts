import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';

/**
 * 플랫폼 하나의 상태. 화면과 함께 쓴다.
 * - `missing`: 설치되어 있지 않다.
 * - `failed`: 켜지 못했거나 거듭 꺼졌다. 까닭은 `error`, 마지막 출력은 `output`.
 */
export type RunState = 'missing' | 'stopped' | 'starting' | 'running' | 'stopping' | 'failed';

export interface PlatformView {
  readonly id: PlatformId;
  readonly name: string;
  readonly label: string;
  readonly state: RunState;
  readonly version: string | null;
  readonly port: number | null;
  /** 틀이 아니라 사람이 따로 띄운 것이다. 틀을 꺼도 함께 꺼지지 않는다. */
  readonly external: boolean;
  /** 쓰기로 한 플랫폼이다. 지금 켜고, 틀을 켤 때도 켠다 */
  readonly enabled: boolean;
  readonly error: string | null;
  /** 실패했을 때 마지막에 찍은 글 */
  readonly output: readonly string[];
}

export interface PlatformsView {
  readonly platforms: readonly PlatformView[];
}
