import { signHeaders, type DeviceKey, type RandomBytes } from './signing';

/** 허브 응답 모양(허브 `src/api/hub.ts` 와 같게 둔다) */
export interface PairResponse {
  readonly deviceId: string;
  readonly verifyCode: string;
}
export interface PairStatus {
  readonly status: 'pending' | 'active';
}
export interface DevicePlatform {
  readonly id: 'dev' | 'research' | 'video';
  readonly name: string;
  readonly label: string;
  readonly running: boolean;
  readonly version: string | null;
}

/** 페어링을 마친 이 기기 */
export interface Identity {
  readonly hub: string;
  readonly deviceId: string;
  readonly key: DeviceKey;
}

export class HubRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HubRequestError';
  }
}

export interface ClientDeps {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly random: RandomBytes;
}

/** 페어링 코드로 대기 기기를 만든다(서명 없음). */
export async function pair(
  deps: ClientDeps,
  hub: string,
  body: { code: string; name: string; os: 'ios' | 'android' | 'other'; publicKey: string },
): Promise<PairResponse> {
  const res = await deps.fetch(`${hub}/device/pair`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return readJson<PairResponse>(res);
}

/** 서명한 요청을 보내는 허브 클라이언트 */
export class HubClient {
  constructor(
    readonly identity: Identity,
    private readonly deps: ClientDeps,
  ) {}

  status(): Promise<PairStatus> {
    return this.json<PairStatus>('GET', '/device/pair/status');
  }

  async platforms(): Promise<DevicePlatform[]> {
    return (await this.json<{ platforms: DevicePlatform[] }>('GET', '/device/platforms')).platforms;
  }

  /** 제품 API 호출. `apiPath` 는 `/api/…` 다. */
  call<T>(platform: DevicePlatform['id'], method: string, apiPath: string, body?: unknown): Promise<T> {
    return this.json<T>(method, `/device/p/${platform}${apiPath}`, body);
  }

  async json<T>(method: string, pathWithQuery: string, body?: unknown): Promise<T> {
    return readJson<T>(await this.send(method, pathWithQuery, body));
  }

  /** 서명해 보낸다. 서명한 경로와 보내는 경로가 같도록 경로를 그대로 붙인다. */
  send(method: string, pathWithQuery: string, body?: unknown): Promise<Response> {
    const bytes = body === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(body));
    const headers: Record<string, string> = signHeaders(
      this.identity.key,
      this.identity.deviceId,
      { method, pathWithQuery, body: bytes },
      this.deps.now(),
      this.deps.random,
    );
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return this.deps.fetch(`${this.identity.hub}${pathWithQuery}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: bytes }),
    });
  }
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
    const reason = typeof data === 'object' && data !== null && typeof (data as { result?: unknown }).result === 'string'
      ? (data as { result: string }).result
      : `허브 요청 실패(${res.status})`;
    throw new HubRequestError(res.status, reason);
  }
  return data as T;
}
