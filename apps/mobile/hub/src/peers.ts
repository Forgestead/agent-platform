import { PLATFORMS, type PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { withDeadline } from '@forgestead/agent-core/platform/deadline.ts';
import { loopbackGet, type LoopbackResponse } from '@forgestead/agent-core/platform/loopback-http.ts';
import { pidAlive, readAnnouncement, versionOf, type Announcement } from '@forgestead/agent-core/platform/peer-file.ts';
import { newNonce, proofMatches, selfProbePath } from '@forgestead/agent-core/platform/peer-proof.ts';
import { PROBE_TIMEOUT_MS } from '@forgestead/agent-core/platform/peers.ts';

/**
 * 떠 있는 제품 찾기. core `listPlatforms` 와 같은 확인(알림 파일, pid, 확인 호출의 id 와 증명)을 하되, 허브는 표에 있는
 * 제품이 아니라서 그 함수를 부를 수 없다. 그래서 core 의 공개 부품으로 같은 확인을 한다(설계 문서 「core 에 없어 …」).
 */

export type PeerProbe = (port: number, path: string, signal: AbortSignal) => Promise<LoopbackResponse>;

export interface PeerFinderOptions {
  readonly runDir: string;
  readonly enabled: boolean;
  readonly probe?: PeerProbe;
  readonly timeoutMs?: number;
}

export interface FoundPeer {
  readonly id: PlatformId;
  readonly name: string;
  readonly label: string;
  readonly running: boolean;
  readonly port: number | null;
  readonly version: string | null;
}

export function isPlatformId(raw: string): raw is PlatformId {
  return PLATFORMS.some((p) => p.id === raw);
}

export class PeerFinder {
  readonly #opts: PeerFinderOptions;

  constructor(opts: PeerFinderOptions) {
    this.#opts = opts;
  }

  /** 제품 하나. 떠 있지 않으면 `running: false`. 던지지 않는다. */
  async find(id: PlatformId): Promise<FoundPeer> {
    const p = PLATFORMS.find((x) => x.id === id)!;
    const down: FoundPeer = { id, name: p.name, label: p.label, running: false, port: null, version: null };
    if (!this.#opts.enabled) {
      return down;
    }
    const note = readAnnouncement(id, this.#opts.runDir);
    if (note === null || !pidAlive(note.pid)) {
      return down;
    }
    const version = await this.#probe(note);
    return version === undefined ? down : { ...down, running: true, port: note.port, version };
  }

  all(): Promise<FoundPeer[]> {
    return Promise.all(PLATFORMS.map((p) => this.find(p.id)));
  }

  /** 맞으면 버전(없으면 null), 아니면 undefined. */
  async #probe(note: Announcement): Promise<string | null | undefined> {
    if (note.proof && note.token === null) {
      return undefined;
    }
    const probe = this.#opts.probe ?? loopbackGet;
    const nonce = newNonce();
    try {
      return await withDeadline(this.#opts.timeoutMs ?? PROBE_TIMEOUT_MS, async (signal) => {
        const res = await probe(note.port, selfProbePath(nonce), signal);
        if (res.status !== 200) {
          return undefined;
        }
        const data = JSON.parse(res.body) as Record<string, unknown> | null;
        if (typeof data !== 'object' || data === null || data.id !== note.id) {
          return undefined;
        }
        if (note.proof && !proofMatches(note.token!, note.id, note.port, nonce, data.proof)) {
          return undefined;
        }
        return versionOf(data.version);
      });
    } catch (e) {
      log.warn(`${note.id} 확인 호출이 실패했습니다: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  }
}
