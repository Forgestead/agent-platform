import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { blockedOnPhone } from '@forgestead/contract/phone.ts';

import type { Manifests } from '../../platforms/manifests.ts';
import { badInput, HubError } from '../errors.ts';
import type { Peers } from '../peers.ts';

/**
 * 승인한 기기의 요청을 제품의 `/api/…` 로 중계한다(설계 문서 「기기 API」).
 * 기기마다 열린 중계를 기억해 두었다가, 기기를 지우면 바로 끊는다.
 */

/** 넘기는 요청 머리글 */
export const FORWARD_REQUEST_HEADERS = ['content-type', 'accept', 'last-event-id'] as const;
/** 돌려주는 응답 머리글 */
export const FORWARD_RESPONSE_HEADERS = ['content-type', 'cache-control'] as const;

/** 경로: `/api` 로 시작하고 조각마다 안전한 글자만. `.`, `..` 조각은 막는다. */
const API_PATH = /^\/api(?:\/[A-Za-z0-9_.~-]+)*\/?$/;
const QUERY = /^(?:\?[\x21-\x7e]*)?$/;

export function validApiPath(apiPath: string): boolean {
  return API_PATH.test(apiPath) && !apiPath.split('/').some((seg) => seg === '.' || seg === '..');
}

export interface ProxyCall {
  readonly deviceId: string;
  readonly platform: PlatformId;
  readonly method: string;
  readonly apiPath: string;
  /** `?` 로 시작하는 쿼리 또는 빈 글 */
  readonly query: string;
  readonly headers: Headers;
  readonly body: Uint8Array;
  /** 폰이 연결을 끊으면 끊긴다 */
  readonly clientSignal: AbortSignal;
}

export class DeviceProxy {
  readonly #peers: Peers;
  readonly #manifests: Manifests;
  readonly #open = new Map<string, Set<AbortController>>();

  constructor(peers: Peers, manifests: Manifests) {
    this.#peers = peers;
    this.#manifests = manifests;
  }

  async call(p: ProxyCall): Promise<Response> {
    if (!validApiPath(p.apiPath) || !QUERY.test(p.query)) {
      throw badInput('중계할 수 없는 경로입니다(/api/… 만, 특수 글자 없이).');
    }
    // 기다리기(제품 찾기) 전에 등록한다. 그 사이에 기기를 지워도 closeDevice 가 이 중계를 끊는다
    const controller = new AbortController();
    const stop = (): void => controller.abort();
    p.clientSignal.addEventListener('abort', stop, { once: true });
    const set = this.#open.get(p.deviceId) ?? new Set<AbortController>();
    set.add(controller);
    this.#open.set(p.deviceId, set);
    const release = (): void => {
      p.clientSignal.removeEventListener('abort', stop);
      set.delete(controller);
      if (set.size === 0 && this.#open.get(p.deviceId) === set) {
        this.#open.delete(p.deviceId);
      }
    };
    let label: string = p.platform;
    try {
      const peer = await this.#peers.find(p.platform);
      label = peer.label;
      if (controller.signal.aborted) {
        throw new HubError(502, '중계를 끊었습니다.');
      }
      if (!peer.running || peer.port === null) {
        throw new HubError(502, `${peer.label} 플랫폼이 실행 중이 아닙니다.`);
      }
      // 막을 것은 플랫폼이 소개서로 알린다. 소개서를 읽지 못하면 넘기지 않는다
      if (blockedOnPhone((await this.#manifests.of(peer.id, peer.port, peer.version)).phone, p.method, p.apiPath)) {
        throw new HubError(403, '이 요청은 PC 화면에서만 할 수 있습니다.');
      }
      const headers: Record<string, string> = { Origin: `http://127.0.0.1:${peer.port}` };
      for (const name of FORWARD_REQUEST_HEADERS) {
        const value = p.headers.get(name);
        if (value !== null) {
          headers[name] = value;
        }
      }
      const res = await forward({
        port: peer.port,
        method: p.method,
        path: `${p.apiPath}${p.query}`,
        headers,
        body: p.body,
        signal: controller.signal,
      });
      const out = new Headers();
      for (const name of FORWARD_RESPONSE_HEADERS) {
        const value = res.headers.get(name);
        if (value !== undefined) {
          out.set(name, value);
        }
      }
      return new Response(releaseOnEnd(res.body, release), { status: res.status, headers: out });
    } catch (e) {
      release();
      if (e instanceof HubError) {
        throw e;
      }
      if (controller.signal.aborted) {
        throw new HubError(502, '중계를 끊었습니다.');
      }
      log.warn(`${p.platform} 중계 실패: ${p.method} ${p.apiPath}: ${e instanceof Error ? e.message : String(e)}`);
      throw new HubError(502, `${label} 플랫폼에 요청하지 못했습니다.`);
    }
  }

  /** 기기의 열린 중계를 모두 끊는다(기기를 지웠을 때). */
  closeDevice(deviceId: string): void {
    for (const c of this.#open.get(deviceId) ?? []) {
      c.abort();
    }
    this.#open.delete(deviceId);
  }

  /** 열린 중계 수(시험, 상태) */
  openCount(deviceId: string): number {
    return this.#open.get(deviceId)?.size ?? 0;
  }
}

/** 흐름이 끝나거나 끊기면 `release` 를 한 번 부른다. */
function releaseOnEnd(body: ReadableStream<Uint8Array>, release: () => void): ReadableStream<Uint8Array> {
  let done = false;
  const once = (): void => {
    if (!done) {
      done = true;
      release();
    }
  };
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const { value, done: end } = await reader.read();
        if (end) {
          once();
          c.close();
        } else {
          c.enqueue(value);
        }
      } catch (e) {
        once();
        c.error(e);
      }
    },
    async cancel(reason) {
      once();
      await reader.cancel(reason);
    },
  });
}
