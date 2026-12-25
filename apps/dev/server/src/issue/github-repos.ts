import { cloneUrl, repoUrl } from '../config/github.ts';
import type { GitHubHttp, Json } from './github-http.ts';
import {
  ACCEPTED_PERMISSIONS_HEADER,
  branchPath,
  EXPIRATION_HEADER,
  GitHubError,
  type GitHubErrorKind,
  isRecord,
  isSuccess,
  MAX_PER_PAGE,
  ownerRepo,
  records,
  seg,
  text,
} from './github-shared.ts';

/** 저장소 정보. `id` 는 표시용(호출에는 쓰지 않는다), `path` 는 `owner/repo`. */
export interface Project {
  readonly id: number;
  readonly path: string;
  readonly defaultBranch: string;
  readonly httpUrl: string;
  readonly webUrl: string;
  /** 소유자 종류(`User`·`Organization`). 새 대상 프로젝트는 개인(User) 저장소만 받는다. */
  readonly ownerType: string;
}

/** 내 저장소 한 건(목록용). `updatedAt` 은 GitHub 의 ISO 문자열 그대로. */
export interface Repo {
  readonly path: string;
  readonly defaultBranch: string;
  readonly isPrivate: boolean;
  readonly archived: boolean;
  readonly fork: boolean;
  readonly updatedAt: string;
  readonly webUrl: string;
}

/** 내 저장소 목록. `truncated` 는 상한에서 잘렸음. */
export interface RepoList {
  readonly repos: readonly Repo[];
  readonly truncated: boolean;
}

/**
 * 설치 점검용 결과(예외 없음). `kind` 가 null 이면 성공. `tokenExpiration` 은 응답 헤더 원문(없으면 null).
 * `acceptedPermissions` 는 `X-Accepted-GitHub-Permissions` 머리글 원문(예: `actions=read` — 거부됐을 때 빠진 권한 이름), 없으면 null.
 */
export interface Probe {
  readonly ok: boolean;
  readonly status: number;
  readonly kind: GitHubErrorKind | null;
  readonly message: string;
  readonly tokenExpiration: string | null;
  readonly acceptedPermissions: string | null;
}

/** 토큰의 계정. `expiresAt` 은 토큰 만료일(`YYYY-MM-DD`), 없거나 모르면 null. */
export interface Account {
  readonly login: string;
  readonly expiresAt: string | null;
}

/** 내 저장소 목록 쪽 수 상한(쪽당 100개 → 1,000개). */
export const MAX_REPO_PAGES = 10;

/** 저장소와 브랜치 조회, 연결 확인. */
export class GitHubRepos {
  readonly #c: GitHubHttp;

  constructor(c: GitHubHttp) {
    this.#c = c;
  }

  async me(): Promise<Account> {
    const raw = await this.#c.send('GET', '/user');
    const login = isRecord(raw.body) ? text(raw.body, 'login', '') : '';
    if (login === '') {
      throw new GitHubError('OTHER', raw.status, 'GitHub 계정을 확인하지 못했습니다');
    }
    const day = /^\d{4}-\d{2}-\d{2}/.exec(raw.headers.get(EXPIRATION_HEADER) ?? '');
    return { login, expiresAt: day === null ? null : day[0] };
  }

  async project(repo: string): Promise<Project> {
    const [o, r] = ownerRepo(repo);
    const p = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}`)).body;
    if (!isRecord(p) || p.id == null) {
      throw new Error(`GitHub 저장소 조회 실패: ${repo}`);
    }
    const path = text(p, 'full_name', repo);
    return {
      id: Number(p.id),
      path,
      defaultBranch: text(p, 'default_branch', 'main'),
      httpUrl: text(p, 'clone_url', cloneUrl(this.#c.config, path)),
      webUrl: text(p, 'html_url', repoUrl(this.#c.config, path)),
      ownerType: text(p.owner, 'type', ''),
    };
  }

  /** 원격에 브랜치가 있는지. 404 → false(그 밖의 실패는 예외). */
  async branchExists(repo: string, branch: string | null | undefined): Promise<boolean> {
    if (branch == null || branch.trim() === '') {
      return false;
    }
    const [o, r] = ownerRepo(repo);
    try {
      const b = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/branches/${branchPath(branch)}`)).body;
      return isRecord(b) && b.name != null;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) {
        return false;
      }
      throw e;
    }
  }

  /**
   * 브랜치 이름 목록(최대 100개, GitHub 가 주는 순서). `search` 가 있으면 이름에 포함된 것만. 질의 탭의 브랜치 선택용.
   * GitHub 는 브랜치 목록의 정렬·검색을 지원하지 않아 첫 쪽을 받아 거른다.
   */
  async branches(repo: string, search: string | null | undefined): Promise<string[]> {
    const [o, r] = ownerRepo(repo);
    const arr = (await this.#c.send('GET', `/repos/${seg(o)}/${seg(r)}/branches?per_page=${MAX_PER_PAGE}`)).body;
    const needle = (search ?? '').trim().toLowerCase();
    const out: string[] = [];
    for (const n of records(arr)) {
      const name = text(n, 'name', '');
      if (name !== '' && (needle === '' || name.toLowerCase().includes(needle))) {
        out.push(name);
      }
    }
    return out;
  }

  /**
   * 토큰의 내 소유 저장소(최근 갱신 순). 쪽당 100개, 최대 `MAX_REPO_PAGES` 쪽. 다음 쪽이 없으면(100개 미만이거나 Link 에 next 없음) 멈춘다.
   * 소유자가 개인 계정(User)이 아닌 항목(조직)은 버린다. 화면이 창을 열 때만 부른다.
   */
  async ownRepos(): Promise<RepoList> {
    if (!this.#c.hasToken()) {
      throw new GitHubError('UNAUTHORIZED', -1, 'GitHub 토큰이 설정되지 않았습니다');
    }
    const repos: Repo[] = [];
    let truncated = false;
    for (let page = 1; page <= MAX_REPO_PAGES; page++) {
      const raw = await this.#c.send('GET', `/user/repos?affiliation=owner&sort=updated&per_page=${MAX_PER_PAGE}&page=${page}`);
      const received = Array.isArray(raw.body) ? raw.body.length : 0;
      for (const n of records(raw.body)) {
        const repo = toRepo(n);
        if (repo !== null) {
          repos.push(repo);
        }
      }
      if (received < MAX_PER_PAGE || !(raw.headers.get('link') ?? '').includes('rel="next"')) {
        break;
      }
      truncated = page === MAX_REPO_PAGES;
    }
    return { repos, truncated };
  }

  /** 저장소 접근 점검. 형식이 틀리면 호출 없이 실패 결과. */
  async probeRepo(repo: string): Promise<Probe> {
    let parts: [string, string];
    try {
      parts = ownerRepo(repo);
    } catch {
      return {
        ok: false,
        status: -1,
        kind: 'REJECTED',
        message: '저장소 형식 오류(owner/repo)',
        tokenExpiration: null,
        acceptedPermissions: null,
      };
    }
    return this.probe(`/repos/${seg(parts[0])}/${seg(parts[1])}`);
  }

  /** `apiPath`(예: `/user`)를 GET 해 상태·만료 헤더·받아들이는 권한 머리글을 돌려준다. 예외를 던지지 않는다. 경로는 부르는 쪽이 만든 고정 글이어야 한다. */
  async probe(apiPath: string): Promise<Probe> {
    try {
      const raw = await this.#c.exchange('GET', apiPath);
      const tokenExpiration = raw.headers.get(EXPIRATION_HEADER);
      const acceptedPermissions = raw.headers.get(ACCEPTED_PERMISSIONS_HEADER);
      if (isSuccess(raw.status)) {
        return { ok: true, status: raw.status, kind: null, message: '', tokenExpiration, acceptedPermissions };
      }
      const e = this.#c.failure(raw);
      return { ok: false, status: raw.status, kind: e.kind, message: e.message, tokenExpiration, acceptedPermissions };
    } catch (e) {
      if (e instanceof GitHubError) {
        return { ok: false, status: e.status, kind: e.kind, message: e.message, tokenExpiration: null, acceptedPermissions: null };
      }
      return { ok: false, status: -1, kind: 'OTHER', message: 'GitHub 호출 실패', tokenExpiration: null, acceptedPermissions: null };
    }
  }
}

function toRepo(n: Json): Repo | null {
  const path = text(n, 'full_name', '');
  if (path === '' || text(n.owner, 'type', '') !== 'User') {
    return null; // 조직 소유 등은 제외
  }
  return {
    path,
    defaultBranch: text(n, 'default_branch', 'main'),
    isPrivate: n.private === true,
    archived: n.archived === true,
    fork: n.fork === true,
    updatedAt: text(n, 'updated_at', ''),
    webUrl: text(n, 'html_url', ''),
  };
}
