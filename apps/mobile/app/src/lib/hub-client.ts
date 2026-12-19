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

  /** 서명해 보낸다. 허브가 받는 꼴(퍼센트 인코딩)로 먼저 바꾼 뒤 그 글로 서명하고 보낸다. */
  send(method: string, rawPathWithQuery: string, body?: unknown): Promise<Response> {
    const pathWithQuery = wirePath(rawPathWithQuery);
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

/**
 * 보낼 그대로의 경로. fetch 가 URL 을 보낼 때 바꾸는 글자(ASCII 밖, 공백, `"<>` 등)를 미리 퍼센트 인코딩해,
 * 서명한 글과 허브가 받는 경로가 같게 한다. `.`, `..` 조각은 URL 이 정리해 버리므로 받지 않는다.
 */
export function wirePath(raw: string): string {
  if (!raw.startsWith('/') || /(^|\/)\.\.?(\/|\?|#|$)/.test(raw) || raw.includes('#')) {
    throw new Error(`보낼 수 없는 경로입니다: ${raw}`);
  }
  return raw.replace(/[^\x21-\x7e]|["<>`{}]/gu, (ch) => encodeURIComponent(ch));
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
