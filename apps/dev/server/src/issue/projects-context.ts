import type { ProjectSettingsValues } from '../api/settings.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { Settings } from '../setting/settings.ts';
import type { GitHubClient } from './github-client.ts';
import type { Project, RepoList } from './github-repos.ts';
import { projectSettingsOf, trimProjectPath as trimSlashes } from './project-settings.ts';
import { ProjectsBranches } from './projects-branches.ts';
import { ProjectsList } from './projects-list.ts';
import { type PolicyChangeVia, type ProjectPolicyChange, ProjectsPolicy } from './projects-policy.ts';
import { ProjectsRepos } from './projects-repos.ts';
import { PROJECT_CACHE_MS, readIssueProjects, serializer } from './projects-store.ts';
import type { IssueSessionStore } from './session-store.ts';

/** `IssueProjects` 가 쓰는 GitHub 호출. */
export type ProjectsGitHub = Pick<GitHubClient, 'hasToken' | 'project' | 'ownRepos' | 'branchExists'>;

/** 대상 프로젝트 부품이 함께 쓰는 의존, 캐시, 저장소 조회. */
export class ProjectsContext {
  readonly config: Pick<IssueConfig, 'projects' | 'label'>;
  readonly github: ProjectsGitHub;
  readonly settings: Pick<Settings, 'get' | 'set'>;
  readonly sessions: Pick<IssueSessionStore, 'findActiveAll'>;
  readonly now: () => number;
  /** 프로젝트가 추가됐을 때 부를 동작(이슈 에이전트가 즉시 스캔을 건다). */
  onAdded: () => void = () => {};
  /** 관문에 닿는 프로젝트 설정이 바뀌었을 때(조립이 `mergePolicyLog` 를 건다 — 정책 시각·알림). 쓰기 뒤 같은 동기 구간에서 부른다 */
  onPolicyChange: (changes: readonly ProjectPolicyChange[], via: PolicyChangeVia) => void = () => {};
  /** 저장소 정보와 읽은 시각(`PROJECT_CACHE_MS` 뒤 다시 읽는다). */
  readonly projectCache = new Map<string, { readonly at: number; readonly project: Project }>();
  /** 자동으로 찾은 배포 브랜치(경로 소문자 → 이름·찾은 시각). 설정을 저장하면 지운다. */
  readonly deployCache = new Map<string, { readonly at: number; readonly branch: string }>();
  /** 진행 중인 저장소 조회. 같은 경로를 동시에 물으면 호출 하나를 함께 기다린다. */
  readonly projectLookups = new Map<string, Promise<Project>>();
  repoCache: { readonly at: number; readonly list: RepoList } | null = null;
  repoFailure: { readonly at: number; readonly error: unknown } | null = null;
  lastAttemptAt = 0;
  /** 목록을 고치는 호출의 줄. */
  readonly changes = serializer();
  /**
   * 내 저장소 목록 조회의 줄. 동시에 온 조회가 GitHub 를 한 번만 부르고 뒤의 것은 그 캐시를 쓴다.
   * Java 는 목록 고치기와 같은 잠금이지만 둘이 함께 보는 상태가 없어 줄을 따로 뒀다(일괄 저장 중에도 목록 창이 뜬다).
   */
  readonly repoFetches = serializer();

  readonly list: ProjectsList;
  readonly repos: ProjectsRepos;
  readonly branches: ProjectsBranches;
  readonly policy: ProjectsPolicy;

  constructor(
    config: Pick<IssueConfig, 'projects' | 'label'>,
    github: ProjectsGitHub,
    settings: Pick<Settings, 'get' | 'set'>,
    sessions: Pick<IssueSessionStore, 'findActiveAll'>,
    now: () => number = Date.now,
  ) {
    this.config = config;
    this.github = github;
    this.settings = settings;
    this.sessions = sessions;
    this.now = now;

    this.list = new ProjectsList(this);
    this.repos = new ProjectsRepos(this);
    this.branches = new ProjectsBranches(this);
    this.policy = new ProjectsPolicy(this);
  }

  /** 토큰이 바뀌었다: 옛 토큰으로 읽은 저장소 정보와 목록을 버린다. */
  forget(): void {
    this.projectCache.clear();
    this.deployCache.clear();
    this.projectLookups.clear();
    this.repoCache = null;
    this.repoFailure = null;
    this.lastAttemptAt = 0;
  }

  setOnAdded(onAdded: () => void): void {
    this.onAdded = onAdded;
  }

  /**
   * 관문에 닿는 프로젝트 설정(개발·배포 브랜치·검사 명령·「배포 브랜치로도 자동 병합」 켬)이 실제로 바뀌면 부른다 — 화면 저장·구성 묶음·
   * 개발 브랜치 자동 감지 어디서든. 쓰기 뒤 같은 동기 구간에서 부르고, 던지면 그대로 올린다(정책 시각을 올리지 못한 채 넘어가지 않게).
   */
  setOnPolicyChange(fn: (changes: readonly ProjectPolicyChange[], via: PolicyChangeVia) => void): void {
    this.onPolicyChange = fn;
  }

  /**
   * 입력 경로를 대상 프로젝트의 정규 경로로 푼다(대소문자 무시, `repo` 처럼 마지막 세그먼트만 줘도 된다).
   * 비어 있으면 대상이 하나일 때 그것. 못 찾으면 null.
   */
  resolveProject(path: string | null | undefined): string | null {
    const targets = this.projects();
    if (path == null || path.trim() === '') {
      return targets.length === 1 ? targets[0]!.trim() : null;
    }
    const p = trimSlashes(path).toLowerCase();
    for (const target of targets) {
      const c = target.trim();
      if (c.toLowerCase() === p || c.toLowerCase().endsWith(`/${p}`)) {
        return c;
      }
    }
    return null;
  }

  /**
   * 저장소 정보. 성공한 조회를 10분 기억하고, 지난 뒤 다시 읽기가 실패하면 지난 값을 쓴다
   * (GitHub 가 잠깐 안 될 때 진행 중 세션이 멈추지 않게).
   */
  project(path: string): Promise<Project> {
    const cached = this.projectCache.get(path);
    if (cached !== undefined && this.now() - cached.at < PROJECT_CACHE_MS) {
      return Promise.resolve(cached.project);
    }
    let lookup = this.projectLookups.get(path);
    if (lookup === undefined) {
      lookup = this.github
        .project(path)
        .then(
          (p) => {
            this.remember(path, p);
            return p;
          },
          (e: unknown) => {
            if (cached !== undefined) {
              return cached.project;
            }
            throw e;
          },
        )
        .finally(() => this.projectLookups.delete(path));
      this.projectLookups.set(path, lookup);
    }
    return lookup;
  }

  remember(path: string, p: Project): void {
    this.projectCache.set(path, { at: this.now(), project: p });
  }

  /** 대상 프로젝트 목록(저장된 값 우선, 없으면 `ISSUE_PROJECTS`). 화면에서 추가·삭제되며 다음 스캔부터 반영된다. */
  projects(): string[] {
    return readIssueProjects(this.settings, this.config.projects);
  }

  /** 저장된 프로젝트 설정(대소문자 무시). */
  settingsOf(path: string): ProjectSettingsValues {
    return projectSettingsOf(this.settings, path);
  }
}
