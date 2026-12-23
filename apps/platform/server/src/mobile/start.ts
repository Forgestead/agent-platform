import { join } from 'node:path';

import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { listen, type Listener, PortInUseError } from '@forgestead/agent-core/http/listen.ts';
import { log } from '@forgestead/agent-core/log.ts';
import type { PeerOptions } from '@forgestead/agent-core/platform/peers.ts';
import type { Hono } from 'hono';

import { ENV_KEYS } from '../config.ts';
import type { Manifests } from '../platforms/manifests.ts';
import { UPLOAD_BODY_MAX } from './http/device-app.ts';
import { Peers } from './peers.ts';
import { assembleHub } from './services.ts';
import { Tailscale } from './tailscale.ts';
import { findTailscale } from './tailscale-cli.ts';

export interface MobileOptions {
  /** 틀의 홈. 기기 목록, 설정, 알림 열쇠는 그 아래 `mobile/` 에 둔다 */
  readonly home: string;
  /** 폰이 붙는 문의 포트(127.0.0.1). `tailscale serve` 가 HTTPS 로 여기에 잇는다 */
  readonly port: number;
  readonly peers: PeerOptions;
  readonly manifests: Manifests;
  readonly installed: () => readonly PlatformId[];
}

/**
 * 모바일 연동을 켠다. 폰이 붙는 문은 틀의 화면과 다른 리스너다: 관리 API 가 밖으로 나가지 않는다.
 * 문의 포트를 다른 프로그램이 쓰고 있어도 틀은 그대로 뜨고, 「모바일 연동」 화면이 까닭을 알린다.
 */
export function startMobile(o: MobileOptions): { readonly manage: Hono; readonly close: () => Promise<void> } {
  let door: Listener | null = null;
  let problem: string | null = null;
  try {
    door = listen(o.port, undefined, { maxRequestBodySize: UPLOAD_BODY_MAX });
  } catch (e) {
    if (!(e instanceof PortInUseError)) {
      throw e;
    }
    problem = `폰이 붙는 포트 ${o.port}를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄거나 환경변수 ${ENV_KEYS.phonePort}로 바꾼 뒤 Forgestead를 다시 실행하세요.`;
    log.warn(problem);
  }
  const hub = assembleHub({
    dir: join(o.home, 'mobile'),
    peers: new Peers(o.peers, o.installed),
    manifests: o.manifests,
    problem,
    tailscale: new Tailscale(findTailscale, o.port),
  });
  door?.serve(hub.device);
  hub.push.start();
  return {
    manage: hub.manage,
    close: async () => {
      hub.push.stop();
      await door?.server.stop(true);
      await Promise.all([hub.store.flush(), hub.settings.flush()]);
    },
  };
}
