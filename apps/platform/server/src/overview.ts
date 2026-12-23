import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { appUrl } from '@forgestead/contract/base.ts';
import { compatibility, type Manifest, MANIFEST_PATH, STATUS_PATH } from '@forgestead/contract/manifest.ts';
import { type Parsed, parseManifest, parseStatus } from '@forgestead/contract/parse.ts';
import type { Status } from '@forgestead/contract/status.ts';

import type { OverviewView, PlatformOverview } from './api/overview.ts';
import type { PlatformView } from './api/platforms.ts';

const LIMIT_MS = 5_000;
/** 상태 답의 상한. 목록마다 상한이 있어 정상 답은 이보다 훨씬 작다. */
const MAX_BYTES = 2 * 1024 * 1024;

export type ReadJson = (port: number, path: string) => Promise<unknown>;

/** 켜진 플랫폼의 소개서와 상태를 모은다. 하나가 답하지 않아도 나머지는 보인다. */
export class Overview {
  readonly #list: () => readonly PlatformView[];
  readonly #read: ReadJson;
  /** 소개서는 판이 바뀌기 전에는 같다 */
  readonly #manifests = new Map<PlatformId, { readonly key: string; readonly manifest: Manifest }>();

  constructor(list: () => readonly PlatformView[], read: ReadJson = readJson) {
    this.#list = list;
    this.#read = read;
  }

  async view(): Promise<OverviewView> {
    return { platforms: await Promise.all(this.#list().map((p) => this.#one(p))) };
  }

  async #one(p: PlatformView): Promise<PlatformOverview> {
    // 꺼진 뒤에도 켜져 있을 때 받은 아이콘을 보인다
    const none = { ...p, icon: this.#manifests.get(p.id)?.manifest.icon ?? null, home: `/${p.id}/`, status: null };
    if (p.state !== 'running' || p.port === null) {
      return { ...none, problem: null };
    }
    try {
      const manifest = await this.#manifest(p, p.port);
      const fit = compatibility(manifest.contract);
      const shown = { ...none, icon: manifest.icon, home: appUrl(manifest.home, `/${p.id}`) };
      if (fit !== 'ok') {
        return {
          ...shown,
          problem: fit === 'update-shell' ? '통합 틀을 새 판으로 올려야 합니다.' : '이 플랫폼을 새 판으로 올려야 합니다.',
        };
      }
      return { ...shown, status: placed(valid(parseStatus(await this.#read(p.port, STATUS_PATH))), p.id), problem: null };
    } catch (e) {
      log.warn(`${p.name} 의 상태를 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return { ...none, problem: '상태를 읽지 못했습니다. 통합 틀보다 오래된 판일 수 있습니다.' };
    }
  }

  async #manifest(p: PlatformView, port: number): Promise<Manifest> {
    const key = `${port} ${p.version}`;
    const cached = this.#manifests.get(p.id);
    if (cached?.key === key) {
      return cached.manifest;
    }
    const manifest = valid(parseManifest(await this.#read(port, MANIFEST_PATH)));
    this.#manifests.set(p.id, { key, manifest });
    return manifest;
  }
}

function valid<T>(parsed: Parsed<T>): T {
  if (!parsed.ok) {
    throw new Error(`약속과 다른 답입니다: ${parsed.problems.join(', ')}`);
  }
  return parsed.value;
}

/** 플랫폼 안의 경로를 틀의 주소로 */
function placed(s: Status, id: PlatformId): Status {
  const at = <T extends { readonly href: string }>(x: T): T => ({ ...x, href: appUrl(x.href, `/${id}`) });
  return { ...s, turns: s.turns.map(at), jobs: s.jobs.map(at), notices: s.notices.map(at) };
}

async function readJson(port: number, path: string): Promise<unknown> {
  return withDeadline(LIMIT_MS, async (signal) => {
    const res = await forward({ port, method: 'GET', path, headers: { Accept: 'application/json' }, body: new Uint8Array(), signal });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) {
        throw new Error('답이 너무 큽니다.');
      }
      chunks.push(chunk);
    }
    if (res.status !== 200) {
      throw new Error(`HTTP ${res.status}`);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  });
}
