import { log } from '@forgestead/agent-core/log.ts';
import { HARNESS_PATH, type HarnessCatalog, type HarnessItem } from '@forgestead/contract/harness.ts';
import { compatibility } from '@forgestead/contract/manifest.ts';
import { parseHarness } from '@forgestead/contract/parse.ts';

import type { HarnessView } from '../api/agents.ts';
import type { PlatformView } from '../api/platforms.ts';
import { type Manifests, type ReadJson, readJson, valid } from '../platforms/manifests.ts';

/** 에이전트가 고를 스킬과 MCP. 「하네스」가 생기기 전까지는 목록을 가졌다고 알린 플랫폼에서 읽어 모은다. */
export async function harness(list: readonly PlatformView[], manifests: Manifests, read: ReadJson = readJson): Promise<HarnessView> {
  const found = (await Promise.all(list.map((p) => one(p, manifests, read)))).filter((c) => c !== null);
  return { ready: found.length > 0, skills: merge(found.map((c) => c.skills)), mcp: merge(found.map((c) => c.mcp)) };
}

async function one(p: PlatformView, manifests: Manifests, read: ReadJson): Promise<HarnessCatalog | null> {
  if (p.state !== 'running' || p.port === null) {
    return null;
  }
  try {
    const manifest = await manifests.of(p.id, p.port, p.version);
    if (manifest.harness !== true || compatibility(manifest.contract) !== 'ok') {
      return null;
    }
    return valid(parseHarness(await read(p.port, HARNESS_PATH)));
  } catch (e) {
    log.warn(`${p.name}의 스킬과 MCP 목록을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
}

/** 이름이 같으면 앞 플랫폼의 것을 쓴다. */
function merge(lists: readonly (readonly HarnessItem[])[]): HarnessItem[] {
  const out = new Map<string, HarnessItem>();
  for (const item of lists.flat()) {
    if (!out.has(item.id)) {
      out.set(item.id, item);
    }
  }
  return [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
}
