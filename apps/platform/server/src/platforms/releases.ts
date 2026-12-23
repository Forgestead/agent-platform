import { type PlatformId, PLATFORMS } from '@forgestead/agent-core/api/peers.ts';

export const REPO = 'Forgestead/agent-platform';
const PER_PAGE = 100;
/** 한 저장소에 플랫폼 여럿의 릴리스가 섞여 있어, 한 플랫폼의 것이 뒤로 밀려도 찾을 만큼 넘겨 본다 */
const MAX_PAGES = 5;
const LIST_LIMIT_MS = 20_000;

/** 릴리스가 나오는 것: 플랫폼과 틀 자신 */
export type ProductId = PlatformId | 'platform';
const PRODUCTS: readonly ProductId[] = [...PLATFORMS.map((p) => p.id), 'platform'];

/** 이 PC 에서 도는 실행 파일 하나 */
export interface Release {
  readonly version: string;
  readonly assetId: number;
  readonly bytes: number;
  readonly sha256: string;
}

export interface Releases {
  /** 플랫폼과 틀마다 가장 새 릴리스 */
  latest(signal: AbortSignal): Promise<ReadonlyMap<ProductId, Release>>;
  download(r: Release, signal: AbortSignal): Promise<ReadableStream<Uint8Array>>;
}

export interface GitHubOptions {
  /** 비공개 저장소의 릴리스를 받을 때만 쓴다 */
  readonly token?: string | undefined;
  readonly api?: string;
  readonly target?: string;
}

/** `release.yml` 이 올리는 파일 이름의 끝(`dev-agent-macos-arm64`). Windows 는 x64 하나다(arm64 에서도 돈다). */
export function targetOf(platform: string = process.platform, arch: string = process.arch): string {
  return platform === 'win32' ? 'windows-x64.exe' : `${platform === 'darwin' ? 'macos' : platform}-${arch}`;
}

/** 저장소의 GitHub 릴리스(`<플랫폼>-v<버전>`) */
export class GitHubReleases implements Releases {
  readonly #base: string;
  readonly #token: string | undefined;
  readonly #target: string;

  constructor({ token, api = 'https://api.github.com', target = targetOf() }: GitHubOptions = {}) {
    this.#base = `${api}/repos/${REPO}/releases`;
    this.#token = token;
    this.#target = target;
  }

  async latest(signal: AbortSignal): Promise<ReadonlyMap<ProductId, Release>> {
    const found = new Map<ProductId, Release>();
    for (let page = 1; page <= MAX_PAGES && found.size < PRODUCTS.length; page += 1) {
      const res = await this.#get(`?per_page=${PER_PAGE}&page=${page}`, 'application/vnd.github+json', signal);
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows)) {
        throw new Error('릴리스 목록이 아닌 답을 받았습니다.');
      }
      for (const id of PRODUCTS) {
        for (const r of rows.map((row) => releaseOf(row, id, this.#target))) {
          const best = found.get(id);
          if (r !== null && (best === undefined || newer(r.version, best.version))) {
            found.set(id, r);
          }
        }
      }
      if (rows.length < PER_PAGE) {
        break;
      }
    }
    return found;
  }

  async download(r: Release, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const res = await this.#get(`/assets/${r.assetId}`, 'application/octet-stream', signal);
    if (res.body === null) {
      throw new Error('빈 답을 받았습니다.');
    }
    return res.body;
  }

  async #get(path: string, accept: string, signal: AbortSignal): Promise<Response> {
    const headers = { Accept: accept, 'User-Agent': 'agent-platform' };
    const auth: Record<string, string> = this.#token === undefined ? {} : { Authorization: `Bearer ${this.#token}` };
    let res = await fetch(this.#base + path, { headers: { ...headers, ...auth }, redirect: 'manual', signal });
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next !== null) {
      // 파일은 다른 호스트에 있다. 토큰을 그리로 보내지 않는다
      res = await fetch(new URL(next, this.#base), { headers, signal });
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(reasonOf(res.status));
    }
    return res;
  }
}

/** 목록은 오래 걸리지 않는다. 받기에는 이 상한을 쓰지 않는다. */
export { LIST_LIMIT_MS };

function reasonOf(status: number): string {
  switch (status) {
    case 401:
    case 404:
      return '릴리스를 볼 권한이 없습니다. 저장소가 비공개인 동안은 토큰이 필요합니다.';
    case 403:
    case 429:
      return 'GitHub 의 요청 한도를 넘었습니다. 한 시간쯤 뒤에 다시 해 보세요.';
    default:
      return `GitHub 가 ${status} 로 답했습니다.`;
  }
}

/** 그 플랫폼의 정식 릴리스이고 이 PC 용 파일과 그 해시가 있을 때만. 파일을 올리는 중인 릴리스는 아직 없는 것으로 본다. */
function releaseOf(raw: unknown, id: ProductId, target: string): Release | null {
  const r = raw as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
  const version = typeof r.tag_name === 'string' ? new RegExp(`^${id}-v(\\d+\\.\\d+\\.\\d+)$`).exec(r.tag_name)?.[1] : undefined;
  if (version === undefined || r.draft === true || r.prerelease === true || !Array.isArray(r.assets)) {
    return null;
  }
  const asset = (r.assets as { name?: unknown; id?: unknown; size?: unknown; digest?: unknown; state?: unknown }[]).find(
    (a) => a.name === `${id === 'platform' ? 'agent-platform' : `${id}-agent`}-${target}` && a.state === 'uploaded',
  );
  const sha256 = typeof asset?.digest === 'string' ? /^sha256:([0-9a-f]{64})$/.exec(asset.digest)?.[1] : undefined;
  if (sha256 === undefined || typeof asset?.id !== 'number' || typeof asset.size !== 'number') {
    return null;
  }
  return { version, assetId: asset.id, bytes: asset.size, sha256 };
}

/** `a` 가 `b` 보다 새 판인가(`major.minor.patch`) */
export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  const i = x!.findIndex((n, k) => n !== y![k]);
  return i >= 0 && x![i]! > (y![i] ?? 0);
}
