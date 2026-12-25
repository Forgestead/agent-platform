import { log } from '@forgestead/agent-core/log.ts';
import { compatibility } from '@forgestead/contract/manifest.ts';
import { parseReceive } from '@forgestead/contract/parse.ts';
import { RECEIVE_PATH, type Receiver, type ReceiversView, type TransferKind } from '@forgestead/contract/transfer.ts';

import type { PlatformView } from './api/platforms.ts';
import { type Manifests, type ReadJson, readJson, valid } from './platforms/manifests.ts';

/** 켜진 플랫폼 가운데 그 종류를 받는 곳. 답하지 않는 플랫폼은 빼고 준다. 보내는 일은 화면이 넘기기(http/gateway.ts)로 한다. */
export async function receivers(
  list: readonly PlatformView[],
  manifests: Manifests,
  kind: string,
  read: ReadJson = readJson,
): Promise<ReceiversView> {
  const one = async (p: PlatformView): Promise<Receiver | null> => {
    if (p.state !== 'running' || p.port === null) {
      return null;
    }
    try {
      const manifest = await manifests.of(p.id, p.port, p.version);
      if (compatibility(manifest.contract) !== 'ok' || !(manifest.receives ?? []).includes(kind as TransferKind)) {
        return null;
      }
      const { places, blocked } = valid(parseReceive(await read(p.port, `${RECEIVE_PATH}?kind=${encodeURIComponent(kind)}`)));
      return { id: p.id, label: p.label, places, blocked };
    } catch (e) {
      log.warn(`${p.name}에서 받을 수 있는지 확인하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  };
  return { receivers: (await Promise.all(list.map(one))).filter((r) => r !== null) };
}
