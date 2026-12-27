import type {
  DeviceOverview,
  DevicePlatform,
  DevicePlatforms,
  HubPlatformId,
  PairRequest,
  PairResponse,
  PairStatus,
  PushKind,
  PushMuted,
  PushState,
} from '@api/mobile.ts';

import type { Identity } from './identity.ts';
import { signHeaders } from './signing.ts';

export type ConfirmKind = 'register' | 'verify';

export class HubRequestError extends Error {
  override readonly name = 'HubRequestError';
  constructor(
    readonly status: number,
    message: string,
    /** 본인 확인이 필요하다(428) */
    readonly confirm: ConfirmKind | null = null,
  ) {
    super(message);
  }
}

type Bytes = Uint8Array<ArrayBuffer>;
export type Fields = Readonly<Record<string, string | number | boolean | null | undefined>>;

export interface ClientDeps {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly now: () => number;
  /** 본인 확인을 받는다. 했으면 true, 사람이 그만뒀으면 false */
  readonly confirm: (hub: HubClient, kind: ConfirmKind) => Promise<boolean>;
}

const EMPTY: Bytes = new Uint8Array();

/** 페어링 코드로 대기 기기를 만든다(서명 없음). */
export async function pair(send: ClientDeps['fetch'], body: PairRequest): Promise<PairResponse> {
  const res = await send('/device/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return readJson<PairResponse>(res);
}

/** 서명한 요청을 보내는 허브 클라이언트 */
export class HubClient {
  readonly identity: Identity;
  readonly #deps: ClientDeps;

  constructor(identity: Identity, deps: ClientDeps) {
    this.identity = identity;
    this.#deps = deps;
  }

  status(): Promise<PairStatus> {
    return this.json<PairStatus>('GET', '/device/pair/status');
  }

  async platforms(): Promise<readonly DevicePlatform[]> {
    return (await this.json<DevicePlatforms>('GET', '/device/platforms')).platforms;
  }

  overview(): Promise<DeviceOverview> {
    return this.json<DeviceOverview>('GET', '/device/overview');
  }

  setPush(subscription: unknown): Promise<PushState> {
    return this.json<PushState>('PUT', '/device/push', subscription);
  }

  clearPush(): Promise<PushState> {
    return this.json<PushState>('DELETE', '/device/push');
  }

  testPush(): Promise<PushState> {
    return this.json<PushState>('POST', '/device/push/test');
  }

  setPushMuted(muted: readonly PushKind[]): Promise<PushMuted> {
    return this.json<PushMuted>('PUT', '/device/push/muted', { muted });
  }

  /** 제품 읽기. `apiPath` 는 `/api/…` 다. */
  get<T>(platform: HubPlatformId, apiPath: string): Promise<T> {
    return this.json<T>('GET', `/device/p/${platform}${apiPath}`);
  }

  async getText(platform: HubPlatformId, apiPath: string): Promise<string> {
    const res = await this.#send('GET', `/device/p/${platform}${apiPath}`, null, null);
    return res.ok ? res.text() : readJson(res);
  }

  /** 그림 같은 파일을 읽는다. */
  async getBlob(platform: HubPlatformId, apiPath: string): Promise<Blob> {
    const res = await this.#send('GET', `/device/p/${platform}${apiPath}`, null, null);
    return res.ok ? res.blob() : readJson(res);
  }

  /** 제품에 JSON 으로 보낸다(research, video). */
  act<T>(platform: HubPlatformId, method: 'POST' | 'PUT' | 'DELETE', apiPath: string, body?: unknown): Promise<T> {
    const bytes = body === undefined ? null : new TextEncoder().encode(JSON.stringify(body));
    return this.#act<T>(platform, method, apiPath, bytes, body === undefined ? null : 'application/json');
  }

  /** 화면이 스스로 보내는 요청(지난번 이후 읽기). 누르지도 않았는데 본인 확인 창이 뜨지 않게, 확인이 필요하면 묻지 않고 실패한다. */
  ask<T>(platform: HubPlatformId, apiPath: string): Promise<T> {
    return this.json<T>('POST', `/device/p/${platform}${apiPath}`, {});
  }

  /** 제품에 폼으로 보낸다(dev 의 POST 는 폼만 읽는다). 빈 칸(null, undefined)은 뺀다. */
  form<T>(platform: HubPlatformId, apiPath: string, fields: Fields): Promise<T> {
    const form = new URLSearchParams();
    for (const [k, v] of Object.entries(fields)) {
      if (v !== null && v !== undefined) {
        form.set(k, String(v));
      }
    }
    return this.#act<T>(platform, 'POST', apiPath, new TextEncoder().encode(form.toString()), 'application/x-www-form-urlencoded');
  }

  /** 파일을 올린다. 서명하려면 보낼 바이트를 미리 알아야 해서 multipart 본문을 먼저 만든다. */
  async upload<T>(platform: HubPlatformId, apiPath: string, form: FormData): Promise<T> {
    const encoded = new Response(form);
    const type = encoded.headers.get('content-type');
    return this.#act<T>(platform, 'POST', apiPath, new Uint8Array(await encoded.arrayBuffer()), type);
  }

  /** 파일 하나를 본문 그대로 올린다(dev 의 사진 첨부). */
  async bytes<T>(platform: HubPlatformId, apiPath: string, file: Blob): Promise<T> {
    return this.#act<T>(platform, 'POST', apiPath, new Uint8Array(await file.arrayBuffer()), 'application/octet-stream');
  }

  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const bytes = body === undefined ? null : new TextEncoder().encode(JSON.stringify(body));
    return readJson<T>(await this.#send(method, path, bytes, body === undefined ? null : 'application/json'));
  }

  /** 상태를 바꾸는 제품 요청. 허브가 본인 확인을 요구하면 확인한 뒤 한 번 다시 보낸다. */
  async #act<T>(platform: HubPlatformId, method: string, apiPath: string, body: Bytes | null, type: string | null): Promise<T> {
    const path = `/device/p/${platform}${apiPath}`;
    try {
      return await readJson<T>(await this.#send(method, path, body, type));
    } catch (e) {
      if (!(e instanceof HubRequestError) || e.confirm === null) {
        throw e;
      }
      if (!(await this.#deps.confirm(this, e.confirm))) {
        throw new HubRequestError(428, '본인 확인을 하지 않아 보내지 않았습니다.');
      }
      return readJson<T>(await this.#send(method, path, body, type));
    }
  }

  /** 허브가 받는 꼴(퍼센트 인코딩)로 먼저 바꾼 뒤 그 글로 서명하고 보낸다. */
  async #send(method: string, rawPath: string, body: Bytes | null, contentType: string | null): Promise<Response> {
    const pathWithQuery = wirePath(rawPath);
    const { deviceId, key } = this.identity;
    const headers = await signHeaders(key, deviceId, { method, pathWithQuery, body: body ?? EMPTY }, this.#deps.now());
    if (body !== null && contentType !== null) {
      headers['Content-Type'] = contentType;
    }
    try {
      return await this.#deps.fetch(pathWithQuery, { method, headers, cache: 'no-store', ...(body === null ? {} : { body }) });
    } catch {
      throw new HubRequestError(0, 'PC에 연결할 수 없습니다. PC가 켜져 있는지, 모바일의 Tailscale이 실행 중인지 확인하세요.');
    }
  }
}

/**
 * 보낼 그대로의 경로. fetch 가 URL 을 보낼 때 바꾸는 글자(ASCII 밖, 공백, `"<>` 등)를 미리 퍼센트 인코딩해,
 * 서명한 글과 허브가 받는 경로가 같게 한다. `.`, `..` 조각은 URL 이 정리해 버리므로 받지 않는다.
 */
export function wirePath(raw: string): string {
  if (!raw.startsWith('/') || /(^|\/)\.\.?(\/|\?|#|$)/.test(raw) || raw.includes('#')) {
    throw new Error(`보낼 수 없는 경로입니다: ${raw}`);
  }
  return raw.replace(/[^\x21-\x7e]|["<>`{}']/gu, (ch) => (ch === "'" ? '%27' : encodeURIComponent(ch)));
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text === '' ? null : JSON.parse(text);
  } catch {
    // 아래에서 상태로 알린다
  }
  if (!res.ok) {
    const r = (typeof data === 'object' && data !== null ? data : {}) as { result?: unknown; confirm?: unknown };
    const confirm = r.confirm === 'register' || r.confirm === 'verify' ? r.confirm : null;
    throw new HubRequestError(res.status, typeof r.result === 'string' ? r.result : `요청이 실패했습니다(${res.status}).`, confirm);
  }
  return data as T;
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** dev 의 `{ok, result}` 답. 200 이어도 ok 가 false 면 실패다. */
export function okOrThrow<T extends { readonly ok: boolean; readonly result?: string }>(res: T): T {
  if (!res.ok) {
    throw new HubRequestError(200, res.result ?? '받아들여지지 않았습니다.');
  }
  return res;
}
