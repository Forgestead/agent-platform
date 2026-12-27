import type { GitHubConfig } from '../config/github.ts';
import type { PullStatus } from './ci.ts';
import type { GitHubDelivery } from './github-delivery.ts';
import { type GitHubClientOptions, GitHubHttp } from './github-http.ts';
import type { Issue } from './github-issues.ts';
import type { MergeOptions, MergeOutcome, PullRequestRef } from './github-pulls.ts';
import type { Account, Probe, Project, RepoList } from './github-repos.ts';
import type { MergeMethod } from './project-settings.ts';

/** 병합 방식(GitHub `merge_method`). 정의는 프로젝트 설정 쪽 한 곳(`project-settings.ts`)이다. */
export type { MergeMethod };

/**
 * GitHub REST API 최소 클라이언트(fine-grained PAT, Bearer 인증).
 * 저장소 조회 / 라벨 이슈 목록(PR 제외) / 이슈 단건 / 이슈 등록 / 이슈 코멘트 / PR 생성,
 * PR 뒤 자동화(3.5.0): PR 상태·체크(GraphQL) / 필수 체크 / 켜진 워크플로 / 작업 로그 끝 / 병합 / 이슈 닫기 / 브랜치 지우기 / 저장소 병합 옵션.
 * 저장소는 `owner/repo` 로 식별한다. 모든 호출에 제한 시간이 있다. **토큰은 로그·오류 글에 싣지 않는다.**
 */
export class GitHubClient {
  readonly #c: GitHubHttp;

  constructor(config: GitHubConfig, options: GitHubClientOptions = {}) {
    this.#c = new GitHubHttp(config, options);
  }

  /** 신뢰 작성자 확인이 켜져 있는지(`GITHUB_TRUSTED_AUTHORS_ONLY`, 기본 켜짐). */
  requiresTrustedAuthor(): boolean {
    return this.#c.requiresTrustedAuthor();
  }

  /** 토큰이 설정돼 있는지(값은 내보내지 않는다). */
  hasToken(): boolean {
    return this.#c.hasToken();
  }

  /** 토큰의 계정과 만료일. 토큰이 무효면 예외(UNAUTHORIZED). */
  me(): Promise<Account> {
    return this.#c.repos.me();
  }

  project(repo: string): Promise<Project> {
    return this.#c.repos.project(repo);
  }

  /** 원격에 브랜치가 있는지. 404 → false(그 밖의 실패는 예외). */
  branchExists(repo: string, branch: string | null | undefined): Promise<boolean> {
    return this.#c.repos.branchExists(repo, branch);
  }

  /** 브랜치 이름 목록(최대 100개, GitHub 가 주는 순서). */
  branches(repo: string, search: string | null | undefined): Promise<string[]> {
    return this.#c.repos.branches(repo, search);
  }

  /** 토큰의 내 소유 저장소(최근 갱신 순). */
  ownRepos(): Promise<RepoList> {
    return this.#c.repos.ownRepos();
  }

  /** 라벨이 붙은 열린 이슈(오래된 순, PR 제외, 최대 50건). */
  openIssues(repo: string, label: string | null | undefined): Promise<Issue[]> {
    return this.#c.issues.openIssues(repo, label);
  }

  /** 열린 이슈 최근 갱신 순(라벨 무관, PR 제외, 최대 `limit`≤100건) — 에이전트 화면 「이슈 목록」용. */
  recentOpenIssues(repo: string, limit: number): Promise<Issue[]> {
    return this.#c.issues.recentOpenIssues(repo, limit);
  }

  issue(repo: string, number: number): Promise<Issue> {
    return this.#c.issues.issue(repo, number);
  }

  /** 이슈 등록(화면의 「새 이슈」). */
  createIssue(repo: string, title: string, description: string | null | undefined, labels: string | null | undefined): Promise<Issue> {
    return this.#c.issues.createIssue(repo, title, description, labels);
  }

  /** 이슈 코멘트 글 목록(`작성자: 본문`) — 분석 맥락으로 쓴다. */
  issueNotes(repo: string, number: number, limit: number): Promise<string[]> {
    return this.#c.issues.issueNotes(repo, number, limit);
  }

  comment(repo: string, number: number, body: string): Promise<void> {
    return this.#c.issues.comment(repo, number, body);
  }

  /** PR 만들기(`head` = 작업 브랜치, `base` = 대상 브랜치). */
  openPullRequest(repo: string, head: string, base: string, title: string, description: string, draft: boolean): Promise<PullRequestRef> {
    return this.#c.pulls.openPullRequest(repo, head, base, title, description, draft);
  }

  /** PR 상태·마지막 커밋의 체크(GraphQL — §2-2). */
  pullStatus(repo: string, number: number): Promise<PullStatus> {
    return this.#c.pulls.pullStatus(repo, number);
  }

  /** 필수 체크 이름: rulesets + 고전 보호(§2-1 의 1). */
  requiredChecks(repo: string, branch: string): Promise<string[]> {
    return this.#c.pulls.requiredChecks(repo, branch);
  }

  /** 꺼진(`disabled_*`) 워크플로 파일 경로 — CI 유무 판정에서 이것만 뺀다(N10). */
  disabledWorkflows(repo: string): Promise<ReadonlySet<string> | null> {
    return this.#c.pulls.disabledWorkflows(repo);
  }

  /** Actions 작업 로그의 끝 `lines` 줄(정한 것 (p)). */
  jobLogTail(repo: string, jobId: number, lines: number): Promise<string | null> {
    return this.#c.pulls.jobLogTail(repo, jobId, lines);
  }

  /** 병합(PUT …/merge, `sha` = 보여 준 head). */
  mergePullRequest(repo: string, number: number, sha: string, method: MergeMethod): Promise<MergeOutcome> {
    return this.#c.pulls.mergePullRequest(repo, number, sha, method);
  }

  /** 이슈 닫기(완료로). */
  closeIssue(repo: string, number: number): Promise<void> {
    return this.#c.issues.closeIssue(repo, number);
  }

  /** 브랜치 지우기. 이미 없으면(404·422) false. 그 밖의 실패는 예외. */
  deleteBranch(repo: string, branch: string): Promise<boolean> {
    return this.#c.pulls.deleteBranch(repo, branch);
  }

  /** 저장소가 허용하는 병합 방식·병합 뒤 브랜치 자동 삭제. 쓰기 권한이 없는 토큰이면 값이 빠져 null. */
  mergeOptions(repo: string): Promise<MergeOptions> {
    return this.#c.pulls.mergeOptions(repo);
  }

  /** 병합 뒤의 결과 읽기(릴리스, 배포, 워크플로 실행, 의존성). */
  get delivery(): GitHubDelivery {
    return this.#c.delivery;
  }

  /** 저장소 접근 점검. 형식이 틀리면 호출 없이 실패 결과. */
  probeRepo(repo: string): Promise<Probe> {
    return this.#c.repos.probeRepo(repo);
  }

  /** 이 저장소에 푸시할 수 있는가(아무것도 쓰지 않는다). */
  pushAccess(repo: string): Promise<'ok' | 'denied' | 'unknown'> {
    return this.#c.pushAccess(repo);
  }

  /** `apiPath`(예: `/user`)를 GET 해 상태·만료 헤더·받아들이는 권한 머리글을 돌려준다. */
  probe(apiPath: string): Promise<Probe> {
    return this.#c.repos.probe(apiPath);
  }
}
