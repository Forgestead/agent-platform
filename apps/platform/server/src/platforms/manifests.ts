import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { type Manifest, MANIFEST_PATH } from '@forgestead/contract/manifest.ts';
import { type Parsed, parseManifest } from '@forgestead/contract/parse.ts';

const LIMIT_MS = 5_000;
/** 답의 상한. 목록마다 상한이 있어 정상 답은 이보다 훨씬 작다. */
const MAX_BYTES = 2 * 1024 * 1024;

export type ReadJson = (port: number, path: string) => Promise<unknown>;

/** 플랫폼의 소개서. 판이 바뀌기 전에는 같으므로 한 번만 읽는다. 홈과 폰 중계(막을 요청)가 함께 쓴다. */
export class Manifests {
  readonly #read: ReadJson;
  readonly #seen = new Map<PlatformId, { readonly key: string; readonly manifest: Manifest }>();

  constructor(read: ReadJson = readJson) {
    this.#read = read;
  }

  /** 떠 있는 플랫폼의 소개서. 읽지 못하거나 약속과 다르면 던진다. */
  async of(id: PlatformId, port: number, version: string | null): Promise<Manifest> {
    const key = `${port} ${version}`;
    const seen = this.#seen.get(id);
    if (seen?.key === key) {
      return seen.manifest;
    }
    const manifest = valid(parseManifest(await this.#read(port, MANIFEST_PATH)));
    this.#seen.set(id, { key, manifest });
    return manifest;
  }

  /** 마지막으로 읽은 것(꺼진 뒤에도 남는다) */
  last(id: PlatformId): Manifest | null {
    return this.#seen.get(id)?.manifest ?? null;
  }
}

export function valid<T>(parsed: Parsed<T>): T {
  if (!parsed.ok) {
    throw new Error(`형식이 다른 응답입니다: ${parsed.problems.join(', ')}`);
  }
  return parsed.value;
}

export async function readJson(port: number, path: string): Promise<unknown> {
  return withDeadline(LIMIT_MS, async (signal) => {
    const res = await forward({ port, method: 'GET', path, headers: { Accept: 'application/json' }, body: new Uint8Array(), signal });
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) {
        throw new Error('응답이 너무 큽니다.');
      }
      chunks.push(chunk);
    }
    if (res.status !== 200) {
      throw new Error(`HTTP ${res.status}`);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  });
}
