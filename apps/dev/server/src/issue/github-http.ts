import { deadline } from '@forgestead/agent-core/platform/deadline.ts';

import { apiUrlPolicy, cloneUrl, type GitHubConfig } from '../config/github.ts';
import { graphqlUrl, parsePullStatusPage } from './ci.ts';
import { GitHubDelivery } from './github-delivery.ts';
import { GitHubIssues } from './github-issues.ts';
import { GitHubPulls } from './github-pulls.ts';
import { GitHubRepos } from './github-repos.ts';
import { classify, GitHubError, isSuccess, ownerRepo, text } from './github-shared.ts';

export const TIMEOUT_MS = 20_000;

/** GraphQL `mergeStateStatus` 가 미리보기 머리글을 요구하는 GHES 를 위해 붙인다(§14 Q5 실측 전의 안전한 쪽). */
const GRAPHQL_ACCEPT = 'application/vnd.github.merge-info-preview+json, application/vnd.github+json';

const MAX_MESSAGE_CHARS = 200;

const API_VERSION = '2022-11-28';

/** 응답 본문 상한(바이트). 이보다 크면 연결 실패로 본다(메모리 보호). */
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export type Json = Record<string, unknown>;

export interface Raw {
  readonly status: number;
  readonly headers: Headers;
  /** JSON 이 아닌 본문(프록시 오류 페이지 등)이면 null — 문구 없이 상태 코드만 쓴다. */
  readonly body: unknown;
}

export interface GitHubClientOptions {
  /** 호출 하나의 제한 시간(연결부터 본문까지). */
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

/** GitHub API 요청 한 번: 주소와 머리글, 상한, 오류 분류, GraphQL. `GitHubClient` 의 부품이 함께 쓴다. */
export class GitHubHttp {
  readonly config: GitHubConfig;
  readonly timeoutMs: number;
  readonly fetch: typeof fetch;

  readonly repos: GitHubRepos;
  readonly issues: GitHubIssues;
  readonly pulls: GitHubPulls;
  readonly delivery: GitHubDelivery;

  constructor(config: GitHubConfig, options: GitHubClientOptions = {}) {
    this.config = config;
    this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
    this.fetch = options.fetch ?? fetch;

    this.repos = new GitHubRepos(this);
    this.issues = new GitHubIssues(this);
    this.pulls = new GitHubPulls(this);
    this.delivery = new GitHubDelivery(this);
  }

  /** 신뢰 작성자 확인이 켜져 있는지(`GITHUB_TRUSTED_AUTHORS_ONLY`, 기본 켜짐). */
  requiresTrustedAuthor(): boolean {
    return this.config.trustedAuthorsOnly;
  }

  /** 토큰이 설정돼 있는지(값은 내보내지 않는다). */
  hasToken(): boolean {
    return this.config.token !== null;
  }

  async send(method: string, path: string, body?: Json): Promise<Raw> {
    const raw = await this.exchange(method, path, body);
    if (!isSuccess(raw.status)) {
      throw this.failure(raw);
    }
    return raw;
  }

  /** GraphQL 호출. 2xx 가 아니면 `GitHubError`, 2xx 면 본문(JSON). 본문의 `errors` 는 부르는 쪽이 읽는다. */
  async graphql(query: string, variables: Json): Promise<unknown> {
    const raw = await this.exchangeAt('POST', graphqlUrl(this.config.apiUrl), { query, variables }, GRAPHQL_ACCEPT);
    if (!isSuccess(raw.status)) {
      throw this.failure(raw);
    }
    return raw.body;
  }

  /**
   * GraphQL 상태 한 쪽을 읽는다. 읽기 실패(PR 을 못 읽은 `errors`·모양 틀림)는 `GitHubError`(OTHER, 200)로 — 글에 토큰이 섞이지 않게.
   * PR 은 읽힌 부분 오류의 글(`checksError`)도 같은 가리기를 거친다.
   */
  readStatusPage(body: unknown): ReturnType<typeof parsePullStatusPage> {
    try {
      const page = parsePullStatusPage(body);
      const error = page.status.checksError ?? null;
      return error === null ? page : { ...page, status: { ...page.status, checksError: this.sanitize(error) } };
    } catch (e) {
      throw new GitHubError('OTHER', 200, this.sanitize(e instanceof Error ? e.message : 'GraphQL 응답을 읽지 못했습니다'));
    }
  }

  async exchange(method: string, path: string, body?: Json): Promise<Raw> {
    return this.exchangeAt(method, this.config.apiUrl + path, body, null);
  }

  /** `url` 로 보낸다(REST 는 `exchange` 가 API 주소를 붙인다). `accept` 가 있으면 Accept 머리글을 그것으로 바꾼다. */
  async exchangeAt(method: string, url: string, body: Json | undefined, accept: string | null): Promise<Raw> {
    const policy = apiUrlPolicy(this.config);
    if (policy === 'INSECURE') {
      // 평문 http 로는 토큰도 요청도 보내지 않는다
      throw new GitHubError('NETWORK', -1, 'GitHub API 주소는 https 여야 합니다(GITHUB_API_URL)');
    }
    const headers: Record<string, string> = {
      Accept: accept ?? 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': 'dev-agent',
    };
    if (this.config.token !== null) {
      headers.Authorization = `Bearer ${this.config.token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    let bytes: Uint8Array;
    // AbortSignal.timeout 을 쓰지 않는다 — Windows 의 Bun 이 그 타이머만 남은 기다림을 풀지 않았다(platform/deadline.ts)
    const limit = deadline(this.timeoutMs);
    try {
      response = await this.fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        // 다른 곳으로 넘기는 응답을 따라가지 않는다(토큰이 든 요청이 다른 호스트로 가지 않게)
        redirect: 'manual',
        signal: limit.signal,
      });
      bytes = await readCapped(response, MAX_RESPONSE_BYTES);
    } catch (e) {
      if (e instanceof GitHubError) {
        throw e;
      }
      // 오류 글에는 종류만 싣는다(주소·헤더가 섞여 나오지 않게)
      throw new GitHubError('NETWORK', -1, `GitHub 연결 실패(${e instanceof Error ? e.name : 'Error'})`);
    } finally {
      limit.clear();
    }
    let json: unknown = null;
    if (bytes.length > 0) {
      try {
        json = JSON.parse(new TextDecoder().decode(bytes));
      } catch {
        json = null;
      }
    }
    return { status: response.status, headers: response.headers, body: json };
  }

  /**
   * 이 저장소에 푸시할 수 있는가. `git push` 가 처음 보내는 읽기 요청만 보내고 아무것도 쓰지 않는다.
   * 403 이면 거절, 2xx 면 된다. 다른 응답이나 연결 실패는 알 수 없음이다.
   */
  async pushAccess(repo: string): Promise<'ok' | 'denied' | 'unknown'> {
    if (this.config.token === null || apiUrlPolicy(this.config) === 'INSECURE') {
      return 'unknown';
    }
    const basic = Buffer.from(`x-access-token:${this.config.token}`, 'utf8').toString('base64');
    const limit = deadline(this.timeoutMs);
    try {
      const r = await this.fetch(`${cloneUrl(this.config, ownerRepo(repo).join('/'))}/info/refs?service=git-receive-pack`, {
        headers: { Authorization: `Basic ${basic}`, 'User-Agent': 'git/dev-agent' },
        redirect: 'manual',
        signal: limit.signal,
      });
      await r.body?.cancel(); // 브랜치 목록은 읽지 않는다
      return isSuccess(r.status) ? 'ok' : r.status === 403 ? 'denied' : 'unknown';
    } catch {
      return 'unknown';
    } finally {
      limit.clear();
    }
  }

  failure(raw: Raw): GitHubError {
    const message = text(raw.body, 'message', '');
    const remainingZero = (raw.headers.get('x-ratelimit-remaining') ?? '').trim() === '0';
    const retryAfter = raw.headers.get('retry-after') !== null;
    const kind = classify(raw.status, remainingZero, retryAfter, message);
    const label =
      kind === 'UNAUTHORIZED'
        ? '토큰 무효·만료'
        : kind === 'NOT_ACCESSIBLE'
          ? '접근 불가(저장소 없음 또는 토큰 범위 밖)'
          : kind === 'RATE_LIMITED'
            ? '응답 한도 초과'
            : kind === 'REJECTED'
              ? '요청 거부'
              : raw.status >= 300 && raw.status < 400
                ? '저장소가 옮겨졌거나 이름이 바뀜(새 이름으로 다시 등록하세요)'
                : '오류';
    const detail = this.sanitize(message);
    return new GitHubError(kind, raw.status, `GitHub ${raw.status} ${label}${detail === '' ? '' : `: ${detail}`}`);
  }

  /** GitHub 오류 문구에서 토큰 값을 가리고 길이를 줄인다. */
  sanitize(s: string): string {
    let t = s.trim().replace(/\s+/g, ' ');
    if (this.config.token !== null) {
      t = t.replaceAll(this.config.token, '***');
    }
    return t.length > MAX_MESSAGE_CHARS ? `${t.slice(0, MAX_MESSAGE_CHARS)}…` : t;
  }
}

/** 본문을 상한까지만 읽는다. 넘으면 연결 실패로 본다. */
async function readCapped(response: Response, max: number): Promise<Uint8Array> {
  if (response.body === null) {
    return new Uint8Array(0);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new GitHubError('NETWORK', -1, 'GitHub 응답이 너무 큽니다');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
