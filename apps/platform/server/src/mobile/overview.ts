import { newestUsage } from '@forgestead/contract/build.ts';
import { STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { parseStatus } from '@forgestead/contract/parse.ts';
import type { Status } from '@forgestead/contract/status.ts';

import pkg from '../../package.json' with { type: 'json' };
import type { DeviceOverview } from '../api/mobile.ts';
import { type ReadJson, readJson, valid } from '../platforms/manifests.ts';
import type { Peers } from './peers.ts';

/** 모바일의 홈과 설정이 쓰는 요약. 약속한 상태만 읽고, 하나가 답하지 않아도 나머지로 답한다. */
export async function deviceOverview(peers: Peers, now: number, read: ReadJson = readJson): Promise<DeviceOverview> {
  const known = await Promise.all(
    (await peers.found()).map(async (p): Promise<{ readonly id: typeof p.id; readonly status: Status } | null> => {
      if (p.port === null) {
        return null;
      }
      try {
        return { id: p.id, status: valid(parseStatus(await read(p.port, STATUS_PATH))) };
      } catch {
        return null;
      }
    }),
  );
  const up = known.filter((k) => k !== null);
  return {
    version: pkg.version,
    turns: Object.fromEntries(up.map((k) => [k.id, k.status.turns.length])),
    usage: newestUsage(
      up.map((k) => k.status.usage),
      now,
    ),
  };
}
