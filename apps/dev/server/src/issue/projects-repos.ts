import { log } from '@forgestead/agent-core/log.ts';

import type { RepoListItem, RepoListResult } from '../api/settings.ts';
import type { RepoList } from './github-repos.ts';
import { GitHubError } from './github-shared.ts';
import { sameProject as same } from './project-settings.ts';
import type { ProjectsContext } from './projects-context.ts';
import { MAX_PROJECTS } from './projects-list.ts';
import { repoReason } from './projects-store.ts';

/** 내 저장소 목록 캐시 유지 시간(밀리초). */
export const REPO_CACHE_MS = 60_000;

/** 목록 조회 시도 사이 최소 간격(밀리초) — `refresh=true` 로 GitHub 호출 한도를 소진하지 못하게. */
export const REPO_REFRESH_MIN_MS = 10_000;

/** 목록 조회 실패 결과 유지 시간(밀리초). */
export const REPO_FAILURE_CACHE_MS = 30_000;

/**
 * 내 저장소 목록 조회 결과: 찾았으면 `path`(정규 경로)·`archived`, 못 찾았거나 목록을 못 읽었으면 `failure`(사람이 읽는 문구).
 * Java 의 `found()` 메서드는 `found` 필드로 뒀다(필드를 보고 형식이 좁혀진다).
 */
export type OwnRepo =
  | { readonly found: true; readonly path: string; readonly archived: boolean; readonly failure: null }
  | { readonly found: false; readonly path: null; readonly archived: false; readonly failure: string };

/** 새로고침 간격 제한에 걸렸고 돌려줄 캐시도 없을 때. */
class RefreshTooSoon extends Error {
  constructor() {
    super('too soon');
    this.name = 'RefreshTooSoon';
  }
}

/** 화면 「GitHub에서 고르기」의 내 저장소 목록(60초 캐시). */
export class ProjectsRepos {
  readonly #c: ProjectsContext;

  constructor(c: ProjectsContext) {
    this.#c = c;
  }

  /**
   * 내 저장소 목록(`repoList(false)` — 60초 캐시를 함께 쓴다, 새 GitHub 호출 경로 없음)에서 `path` 를 대소문자 무시로 찾는다.
   * 목록에 없으면 다른 사람·조직 저장소로 보고, GitHub 이슈 조회까지 가지 않게 `failure` 를 돌려준다.
   */
  async findOwnRepo(path: string): Promise<OwnRepo> {
    const list = await this.repoList(false);
    if (!list.ok) {
      return { found: false, path: null, archived: false, failure: list.reason };
    }
    const hit = list.repos.find((r) => same(path, r.path));
    if (hit !== undefined) {
      return { found: true, path: hit.path, archived: hit.archived, failure: null };
    }
    return { found: false, path: null, archived: false, failure: `'${path}' 는 대상 프로젝트도, 내 GitHub 저장소 목록에도 없습니다.` };
  }

  /**
   * 내 GitHub 저장소 목록(화면 「GitHub에서 고르기」). 성공: `ok=true`, `repos`(`selected` 는 지금 대상인지), `truncated`, `max`.
   * 실패: `ok=false` + 사람이 읽는 `reason`(토큰·헤더 값 없음). 성공 결과는 60초 캐시(`refresh=true` 면 무시), `selected` 는 매번 계산한다.
   */
  async repoList(refresh: boolean): Promise<RepoListResult> {
    if (!this.#c.github.hasToken()) {
      return repoFailure('GitHub 토큰이 설정되지 않았습니다. 서버 .env 의 GITHUB_TOKEN 을 확인하세요.');
    }
    let list: RepoList;
    try {
      list = await this.#c.repoFetches(() => this.#cachedRepos(refresh));
    } catch (e) {
      if (e instanceof RefreshTooSoon) {
        return repoFailure('잠시 뒤 다시 시도하세요.');
      }
      if (e instanceof GitHubError) {
        log.warn(`GitHub 저장소 목록 조회 실패: kind=${e.kind} status=${e.status}`);
        return repoFailure(repoReason(e));
      }
      // 종류만 남긴다(오류 글에 주소·헤더가 섞여 있을 수 있다)
      log.warn(`GitHub 저장소 목록 조회 실패: ${e instanceof Error ? e.name : typeof e}`);
      return repoFailure('GitHub 저장소 목록을 가져오지 못했습니다.');
    }
    // 기다린 뒤에 읽는다 — 캐시에서 온 목록이어도 selected 는 지금의 대상 기준
    const selected = this.#c.projects();
    const repos: RepoListItem[] = list.repos.map((r) => ({
      path: r.path,
      defaultBranch: r.defaultBranch,
      private: r.isPrivate,
      archived: r.archived,
      fork: r.fork,
      updatedAt: r.updatedAt,
      webUrl: r.webUrl,
      selected: selected.some((c) => same(c, r.path)),
    }));
    return { max: MAX_PROJECTS, ok: true, repos, truncated: list.truncated };
  }

  /** `repoFetches` 줄 안에서만 부른다. */
  async #cachedRepos(refresh: boolean): Promise<RepoList> {
    const cache = this.#c.repoCache;
    const now = this.#c.now();
    if (!refresh && cache !== null && now - cache.at < REPO_CACHE_MS) {
      return cache.list;
    }
    if (refresh && this.#c.lastAttemptAt !== 0 && now - this.#c.lastAttemptAt < REPO_REFRESH_MIN_MS) {
      if (cache !== null) {
        return cache.list;
      }
      throw new RefreshTooSoon();
    }
    const failure = this.#c.repoFailure;
    if (!refresh && failure !== null && now - failure.at < REPO_FAILURE_CACHE_MS) {
      throw failure.error; // 실패도 잠시 기억한다 — 화면의 목록 조회가 GitHub 호출 한도를 두드리지 않게
    }
    this.#c.lastAttemptAt = now;
    try {
      const fresh = await this.#c.github.ownRepos();
      this.#c.repoCache = { at: now, list: fresh };
      this.#c.repoFailure = null;
      return fresh;
    } catch (e) {
      this.#c.repoFailure = { at: now, error: e };
      throw e;
    }
  }
}

export function repoFailure(reason: string): RepoListResult {
  return { max: MAX_PROJECTS, ok: false, reason, repos: [], truncated: false };
}
