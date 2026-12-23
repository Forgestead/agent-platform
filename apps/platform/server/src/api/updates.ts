import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';

/** 설치나 업데이트가 어디까지 왔는지 */
export interface InstallJob {
  readonly phase: 'downloading' | 'checking' | 'replacing';
  /** 받은 만큼(0~100) */
  readonly percent: number;
}

export interface PlatformUpdate {
  readonly id: PlatformId;
  /** 틀이 설치한 판. 설치하지 않았으면 null */
  readonly installed: string | null;
  /** 이 PC 에서 도는 가장 새 릴리스. 아직 확인하지 못했거나 없으면 null */
  readonly latest: { readonly version: string; readonly bytes: number } | null;
  /** 설치한 것보다 새 판이 있다 */
  readonly outdated: boolean;
  readonly job: InstallJob | null;
  /** 마지막 설치나 업데이트가 실패한 까닭 */
  readonly error: string | null;
}

/** `GET /api/updates` */
export interface UpdatesView {
  /** 소스에서 띄운 틀이면 false. 플랫폼도 소스에서 돌아 설치하고 올릴 것이 없다 */
  readonly managed: boolean;
  /** 틀 자신. 스스로 바꾸지는 않고, 새 판이 나오면 받을 곳을 알린다 */
  readonly shell: { readonly version: string; readonly newer: { readonly version: string; readonly url: string } | null };
  readonly checkedAt: number | null;
  /** 새 판을 확인하지 못한 까닭 */
  readonly problem: string | null;
  readonly platforms: readonly PlatformUpdate[];
}
