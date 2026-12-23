import { log } from '@forgestead/agent-core/log.ts';
import { deadline } from '@forgestead/agent-core/platform/deadline.ts';

import { apiUrlPolicy } from '../config/github.ts';
import { MAX_CONTEXT_PAGES, mergePages, PULL_STATUS_QUERY, type PullStatus, tailLines } from './ci.ts';
import type { GitHubHttp, Raw } from './github-http.ts';
import {
  branchPath,
  GitHubError,
  isRecord,
  isSuccess,
  issueNumber,
  MAX_LIST_PAGES,
  MAX_PER_PAGE,
  ownerRepo,
  records,
  seg,
  text,
} from './github-shared.ts';
import type { MergeMethod } from './project-settings.ts';

/** 만든 PR: 웹 주소와 번호. */
export interface PullRequestRef {
  readonly url: string;
  readonly number: number;
}

/** 저장소가 허용하는 병합 방식·병합 뒤 브랜치 자동 삭제. 쓰기 권한이 없는 토큰이면 값이 빠져 null. */
export interface MergeOptions {
  readonly merge: boolean | null;
  readonly squash: boolean | null;
  readonly rebase: boolean | null;
  readonly deleteBranchOnMerge: boolean | null;
}

/**
 * 병합 결과(예외 없음). 실패 종류: 409 head 바뀜 · 405 병합할 수 없음(방식·보호 규칙) · 403 권한 · 그 밖의 4xx 거부 ·
 * 5xx·연결 실패는 모름(`status` -1 = 응답 없음 — 병합됐는지 PR 을 다시 읽어 봐야 한다).
 */
export type MergeOutcome =
  | { readonly merged: true; readonly sha: string }
  | {
      readonly merged: false;
      readonly status: number;
      readonly kind: 'HEAD_CHANGED' | 'NOT_MERGEABLE' | 'REJECTED' | 'FORBIDDEN' | 'UNKNOWN';
      readonly message: string;
    };

/** 작업 로그에서 읽는 상한(끝부분만 남긴다). */
export const MAX_LOG_BYTES = 2 * 1024 * 1024;

/** 작업 로그를 받으며 버리는 것까지 합친 상한 — 넘으면 로그 없음으로 본다(거기까지의 끝은 로그의 끝이 아니다). */
const MAX_LOG_STREAM_BYTES = 64 * 1024 * 1024;

/** 병합 방식: 프로젝트 설정 → 저장소가 허용하는 것 merge → squash → rebase → 모르면 merge(정한 것 (j)). */
export function pickMethod(saved: MergeMethod | null, opts: MergeOptions | null): MergeMethod {
  if (saved !== null) {
    return saved;
  }
  for (const m of ['merge', 'squash', 'rebase'] as const) {
    if (opts?.[m] === true) {
      return m;
    }
  }
  return 'merge';
}

/** PR: 열기, 상태, 필수 체크, 실패 로그, 병합, 브랜치 지우기. */
export class GitHubPulls {
  readonly #c: GitHubHttp;

  constructor(c: GitHubHttp) {
    this.#c = c;
  }

  /**
   * PR 만들기(`head` = 작업 브랜치, `base` = 대상 브랜치). `draft`: PR 뒤 자동화를 켠 세션은 일반 PR(§1-2).
   * 돌려주는 값: 웹 주소와 번호.
   */
  async openPullRequest(
    repo: string,
    head: string,
    base: string,
    title: string,
    description: string,
    draft: boolean,
  ): Promise<PullRequestRef> {
    const [o, r] = ownerRepo(repo);
    const pr = (await this.#c.send('POST', `/repos/${seg(o)}/${seg(r)}/pulls`, { title, head, base, body: description, draft })).body;
    const url = text(pr, 'html_url', '');
    const number = isRecord(pr) && typeof pr.number === 'number' ? pr.number : 0;
    log.info(`GitHub PR 생성 repo=${repo} ${head} -> ${base} #${number}${draft ? ' (draft)' : ''}`);
    return { url, number };
  }

  /**
   * PR 상태·마지막 커밋의 체크(GraphQL — §2-2). contexts 는 100개씩 `MAX_CONTEXT_PAGES` 쪽까지(넘으면 `truncated`).
   * 뒤 쪽의 head 가 첫 쪽과 다르면(읽는 사이 푸시) 예외. PR 은 읽혔는데 응답에 오류가 섞였으면 예외 없이 `checksError` 에 싣는다.
   */
  async pullStatus(repo: string, number: number): Promise<PullStatus> {
    const [owner, name] = ownerRepo(repo);
    issueNumber(number);
    let cursor: string | null = null;
    let first: PullStatus | null = null;
    const more: PullStatus[] = [];
    for (let i = 0; i < MAX_CONTEXT_PAGES; i++) {
      const page = this.#c.readStatusPage(await this.#c.graphql(PULL_STATUS_QUERY, { owner, name, number, cursor }));
      if (first === null) {
        first = page.status;
      } else if (page.status.headRefOid !== first.headRefOid) {
        // 쪽을 넘기는 사이 푸시가 왔다 — 두 커밋의 체크를 섞어 판정하지 않는다(부르는 쪽이 다음 주기에 다시 읽는다)
        throw new GitHubError('OTHER', 200, 'PR 상태를 읽는 사이 PR head 가 바뀌었습니다');
      } else {
        more.push(page.status);
      }
      cursor = page.next;
      if (cursor === null) {
        return mergePages(first, more, false);
      }
    }
    return mergePages(first!, more, true);
  }

  /**
   * 필수 체크 이름: rulesets + 고전 보호(§2-1 의 1). **읽지 못하면 예외** — 부르는 쪽이 「모름」, 곧 CI 가 있다고 본다(N10:
   * 실패를 「필수 체크 없음」으로 삼키면 CI 가 있는 저장소를 「CI 없음」으로 읽을 수 있다). 「규칙 없음」으로 읽는 것은 둘뿐이다:
   * 규칙 API 가 없는 GHES(404), 규칙을 둘 수 없는 요금제의 403(`planLacksRules` — 무료 요금제의 비공개 저장소).
   * 규칙은 쪽을 넘겨 읽는다(쪽마다 100개).
   */
  async requiredChecks(repo: string, branch: string): Promise<string[]> {
    const [o, r] = ownerRepo(repo);
    const path = branchPath(branch);
    const names = new Set<string>();
    for (let page = 1; page <= MAX_LIST_PAGES; page++) {
      const raw = await this.#c.exchange('GET', `/repos/${seg(o)}/${seg(r)}/rules/branches/${path}?per_page=${MAX_PER_PAGE}&page=${page}`);
      if (raw.status === 404 || planLacksRules(raw)) {
        break; // 규칙 집합을 모르는 GHES · 규칙을 둘 수 없는 요금제 — 고전 보호만 본다
      }
      if (!isSuccess(raw.status)) {
        throw this.#c.failure(raw);
      }
      const rules = records(raw.body);
      for (const rule of rules) {
        if (rule.type === 'required_status_checks' && isRecord(rule.parameters)) {
          for (const c of records(rule.parameters.required_status_checks)) {
            if (typeof c.context === 'string') {
              names.add(c.context);
            }
          }
        }
      }
      if (rules.length < MAX_PER_PAGE) {
        break;
      }
    }
    const b = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/branches/${path}`)).body;
    const rsc = isRecord(b) && isRecord(b.protection) ? b.protection.required_status_checks : null;
    if (isRecord(rsc)) {
      for (const c of Array.isArray(rsc.contexts) ? rsc.contexts : []) {
        if (typeof c === 'string') {
          names.add(c);
        }
      }
      for (const c of records(rsc.checks)) {
        if (typeof c.context === 'string') {
          names.add(c.context);
        }
      }
    }
    return [...names];
  }

  /**
   * 꺼진(`disabled_*`) 워크플로 파일 경로 — CI 유무 판정에서 이것만 뺀다(N10). 목록에 없는 경로(이 PR 이 처음 더해 아직 등록되지 않은
   * 워크플로)는 남는다 — Actions 는 PR head 의 워크플로를 돌린다. 쪽을 넘겨 끝까지 읽는다. 읽지 못하면 null(아무것도 빼지 않는다).
   */
  async disabledWorkflows(repo: string): Promise<ReadonlySet<string> | null> {
    const [o, r] = ownerRepo(repo);
    try {
      const paths = new Set<string>();
      for (let page = 1; page <= MAX_LIST_PAGES; page++) {
        const body = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/actions/workflows?per_page=${MAX_PER_PAGE}&page=${page}`)).body;
        const list = isRecord(body) ? records(body.workflows) : [];
        for (const w of list) {
          if (typeof w.state === 'string' && w.state.startsWith('disabled') && typeof w.path === 'string') {
            paths.add(w.path);
          }
        }
        const total = isRecord(body) && typeof body.total_count === 'number' ? body.total_count : 0;
        if (list.length < MAX_PER_PAGE || page * MAX_PER_PAGE >= total) {
          break;
        }
      }
      return paths;
    } catch {
      return null;
    }
  }

  /**
   * Actions 작업 로그의 끝 `lines` 줄(정한 것 (p)). GitHub 가 넘겨주는 주소(서명된 임시 주소)를 **토큰 없이** 받는다 —
   * https 일 때만(시험의 로컬 http 주소는 예외). 끝 `MAX_LOG_BYTES` 만 남긴다. 어떤 실패든, 로그가 받는 상한(64MB)을 넘어 끝까지
   * 읽지 못해도 null(로그 없이도 체크 이름으로 고친다).
   */
  async jobLogTail(repo: string, jobId: number, lines: number): Promise<string | null> {
    try {
      const [o, r] = ownerRepo(repo);
      const raw = await this.#c.exchange('GET', `/repos/${seg(o)}/${seg(r)}/actions/jobs/${issueNumber(jobId)}/logs`);
      const location = raw.headers.get('location');
      if (raw.status !== 302 || location === null) {
        return null;
      }
      const url = new URL(location);
      const local =
        apiUrlPolicy(this.#c.config) === 'LOCAL_HTTP' &&
        url.protocol === 'http:' &&
        (url.hostname === '127.0.0.1' || url.hostname === 'localhost');
      if (url.protocol !== 'https:' && !local) {
        return null;
      }
      const limit = deadline(this.#c.timeoutMs);
      try {
        // Authorization 을 넣지 않는다 — 넘겨받은 주소는 그 자체로 서명돼 있고, 토큰을 다른 호스트로 보내지 않는다
        const response = await this.#c.fetch(url.href, {
          method: 'GET',
          headers: { 'User-Agent': 'dev-agent' },
          redirect: 'manual',
          signal: limit.signal,
        });
        if (!isSuccess(response.status)) {
          await response.body?.cancel().catch(() => undefined);
          return null;
        }
        const bytes = await readTail(response, MAX_LOG_BYTES, MAX_LOG_STREAM_BYTES);
        return bytes === null ? null : tailLines(new TextDecoder().decode(bytes), lines);
      } finally {
        limit.clear();
      }
    } catch {
      return null;
    }
  }

  /** 병합(PUT …/merge, `sha` = 보여 준 head). 예외를 던지지 않는다 — 응답 코드로 나눈다(§5 의 표). */
  async mergePullRequest(repo: string, number: number, sha: string, method: MergeMethod): Promise<MergeOutcome> {
    const [o, r] = ownerRepo(repo);
    let raw: Raw;
    try {
      raw = await this.#c.exchange('PUT', `/repos/${seg(o)}/${seg(r)}/pulls/${issueNumber(number)}/merge`, { sha, merge_method: method });
    } catch (e) {
      return { merged: false, status: -1, kind: 'UNKNOWN', message: e instanceof GitHubError ? e.message : 'GitHub 연결 실패' };
    }
    if (isSuccess(raw.status) && isRecord(raw.body) && raw.body.merged === true) {
      log.info(`GitHub PR 병합 repo=${repo} #${number} ${method}`);
      return { merged: true, sha: text(raw.body, 'sha', sha) };
    }
    const message = this.#c.failure(raw).message;
    const kind =
      raw.status === 409
        ? 'HEAD_CHANGED'
        : raw.status === 405
          ? 'NOT_MERGEABLE'
          : raw.status === 403
            ? 'FORBIDDEN'
            : raw.status >= 400 && raw.status < 500
              ? 'REJECTED'
              : 'UNKNOWN';
    return { merged: false, status: raw.status, kind, message };
  }

  /** 브랜치 지우기. 이미 없으면(404·422) false. 그 밖의 실패는 예외. */
  async deleteBranch(repo: string, branch: string): Promise<boolean> {
    const [o, r] = ownerRepo(repo);
    const raw = await this.#c.exchange('DELETE', `/repos/${seg(o)}/${seg(r)}/git/refs/heads/${branchPath(branch)}`);
    if (isSuccess(raw.status)) {
      log.info(`GitHub 브랜치 지움 repo=${repo} branch=${branch}`);
      return true;
    }
    if (raw.status === 404 || raw.status === 422) {
      return false;
    }
    throw this.#c.failure(raw);
  }

  /** 저장소가 허용하는 병합 방식·병합 뒤 브랜치 자동 삭제. 쓰기 권한이 없는 토큰이면 값이 빠져 null. */
  async mergeOptions(repo: string): Promise<MergeOptions> {
    const [o, r] = ownerRepo(repo);
    const p = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}`)).body;
    const flag = (k: string): boolean | null => {
      const v = isRecord(p) ? p[k] : undefined;
      return typeof v === 'boolean' ? v : null;
    };
    return {
      merge: flag('allow_merge_commit'),
      squash: flag('allow_squash_merge'),
      rebase: flag('allow_rebase_merge'),
      deleteBranchOnMerge: flag('delete_branch_on_merge'),
    };
  }
}

/**
 * 본문의 끝부분만 읽는다: 조각을 이어 붙이다 `keep` 바이트를 넘으면 앞을 버린다. 받은 합계가 `maxStream` 을 넘으면
 * 읽기를 멈추고 null 을 돌려준다(큰 로그로 메모리·시간을 쓰지 않게) — 거기까지의 끝은 로그의 끝이 아니라 가운데라,
 * 실패 원인이 든 끝인 것처럼 내주지 않는다.
 */
export async function readTail(response: Response, keep: number, maxStream: number): Promise<Uint8Array | null> {
  if (response.body === null) {
    return new Uint8Array(0);
  }
  const chunks: Uint8Array[] = [];
  let held = 0;
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    chunks.push(value);
    held += value.length;
    total += value.length;
    // 앞 조각을 버려도 `keep` 이상 남으면 버린다
    while (chunks.length > 1 && held - chunks[0]!.length >= keep) {
      held -= chunks.shift()!.length;
    }
    if (total > maxStream) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
  }
  const out = new Uint8Array(held);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return held > keep ? out.subarray(held - keep) : out;
}

/**
 * 규칙 API 의 403 이 「이 요금제에서는 브랜치 규칙을 쓸 수 없다」는 답인가 — 무료 요금제의 비공개 저장소가 낸다(실측 2026-12:
 * `Upgrade to GitHub Pro or make this repository public to enable this feature.`). 규칙을 둘 수 없으니 필수 체크도 없다.
 * 토큰 권한이 모자란 403(`Resource not accessible …`)은 여기에 들지 않는다 — 그것은 읽지 못한 것이다.
 */
function planLacksRules(raw: Raw): boolean {
  return raw.status === 403 && /upgrade to github\b.*\bto enable this feature/i.test(text(raw.body, 'message', ''));
}
