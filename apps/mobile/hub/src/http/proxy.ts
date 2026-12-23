import type { PlatformId } from '@forgestead/agent-core/api/peers.ts';
import { forward } from '@forgestead/agent-core/http/loopback-forward.ts';
import { log } from '@forgestead/agent-core/log.ts';
import { HubError, badInput } from '../errors.ts';
import type { PeerFinder } from '../peers.ts';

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

/**
 * 폰에서 막는 상태 변경(GET, HEAD 는 둔다). PC 에서 명령을 띄우게 되는 설정과 폴더 등록, 플랫폼 자체를 다루는 것이다.
 * 일(이슈 시작, 확인 답, 루틴, 질의, 대화)은 막지 않는다. 앞부분이 같고 뒤가 `/` 이거나 끝일 때 걸린다.
 */
export const DEVICE_BLOCKED: Readonly<Record<PlatformId, readonly string[]>> = {
  dev: [
    '/api/maintain', // 플랫폼 관리 세션(이 저장소를 고치고 명령 실행)
    '/api/system', // 재시작, 종료
    '/api/platform', // 연동 시험
    '/api/mcp-servers', // MCP 서버 명령 등록
    '/api/bundle', // 구성 가져오기
    '/api/skills',
    '/api/agent-models',
    '/api/agent-subagents',
    '/api/agent-teams',
    '/api/project-settings', // 검사 명령 등
    '/api/issue-automation', // 자동 병합
    '/api/workspaces', // 폴더 등록과 설정, 되돌리기, 지우기(대화는 아래 DEVICE_ALLOWED)
  ],
  research: ['/api/maintain', '/api/system'],
  video: [
    '/api/maintain',
    '/api/system',
    '/api/settings', // Google 키
    '/api/youtube', // 유튜브 연결과 끊기
  ],
};

/** 막은 앞부분 안에서 폰에 여는 것: PC 에서 이미 등록한 작업 공간의 대화(요청, 도구 실행 허용과 거부, 멈추기) */
const DEVICE_ALLOWED: Readonly<Record<PlatformId, readonly RegExp[]>> = {
  dev: [/^\/api\/workspaces\/\d+\/ask$/, /^\/api\/workspaces\/approvals\/\d+$/, /^\/api\/workspaces\/turns\/\d+\/abort$/],
  research: [],
  video: [],
};

/** 앞부분만이 아니라 경로 전체가 같을 때만 막는 것(아래 조각은 일이다) */
const DEVICE_BLOCKED_EXACT: Readonly<Record<PlatformId, readonly RegExp[]>> = {
  dev: [],
  // 프로젝트 등록(폴더)과 프로젝트 설정(셸 읽기 경로), 연구실 설정(자동 병합, 실행기)
  research: [/^\/api\/projects$/, /^\/api\/projects\/[^/]+$/, /^\/api\/projects\/[^/]+\/harness$/],
  // 프로젝트 지우기와 설정 고치기(만들기는 된다)
  video: [/^\/api\/projects\/[^/]+$/],
};

export function blockedForDevice(platform: PlatformId, method: string, apiPath: string): boolean {
  if (method === 'GET' || method === 'HEAD') {
    return false;
  }
  const path = apiPath.toLowerCase().replace(/\/$/, '');
  if (DEVICE_ALLOWED[platform].some((re) => re.test(path))) {
    return false;
  }
  return (
    DEVICE_BLOCKED[platform].some((p) => path === p || path.startsWith(`${p}/`)) ||
    DEVICE_BLOCKED_EXACT[platform].some((re) => re.test(path))
  );
}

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
  readonly #peers: PeerFinder;
  readonly #open = new Map<string, Set<AbortController>>();

  constructor(peers: PeerFinder) {
    this.#peers = peers;
  }

  async call(p: ProxyCall): Promise<Response> {
    if (!validApiPath(p.apiPath) || !QUERY.test(p.query)) {
      throw badInput('중계할 수 없는 경로입니다(/api/… 만, 특수 글자 없이).');
    }
    if (blockedForDevice(p.platform, p.method, p.apiPath)) {
      throw new HubError(403, '이 요청은 PC 화면에서만 할 수 있습니다.');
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
        throw new HubError(502, `${peer.label} 플랫폼이 떠 있지 않습니다.`);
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
