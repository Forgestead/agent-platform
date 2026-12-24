import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { PLATFORMS } from '@forgestead/agent-core/api/peers.ts';
import { findPlatform, type PeerOptions } from '@forgestead/agent-core/platform/peers.ts';

import type { DevicePlatform } from '../api/mobile.ts';

export interface FoundPeer extends DevicePlatform {
  readonly port: number | null;
}

export function isPlatformId(raw: string): raw is PlatformId {
  return PLATFORMS.some((p) => p.id === raw);
}

/**
 * 폰에 보일 플랫폼(설치된 것)과 지금 떠 있는 자리. 폰의 요청은 틀이 기억하는 포트로 바로 보내지 않고 그때마다 확인 호출로
 * 다시 찾는다. 플랫폼이 죽고 그 포트를 다른 프로그램이 잡아도 폰의 요청이 거기로 가지 않는다.
 */
export class Peers {
  readonly #opts: PeerOptions;
  readonly #installed: () => readonly PlatformId[];

  constructor(opts: PeerOptions, installed: () => readonly PlatformId[]) {
    this.#opts = opts;
    this.#installed = installed;
  }

  /** 플랫폼 하나. 떠 있지 않으면 `running: false`. 던지지 않는다. */
  async find(id: PlatformId): Promise<FoundPeer> {
    const { name, label } = PLATFORMS.find((p) => p.id === id)!;
    const found = await findPlatform(id, this.#opts);
    return { id, name, label, running: found !== null, port: found?.port ?? null, version: found?.version ?? null };
  }

  /** 설치된 플랫폼과 지금 떠 있는 자리 */
  found(): Promise<FoundPeer[]> {
    return Promise.all(this.#installed().map((id) => this.find(id)));
  }

  /** 폰 화면에 나오는 것: 설치된 플랫폼만 */
  async installed(): Promise<DevicePlatform[]> {
    return (await this.found()).map(({ id, name, label, running, version }) => ({ id, name, label, running, version }));
  }
}
