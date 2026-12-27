import type { ActionResult } from '../api/common.ts';
import type {
  ProjectBranchSettings,
  ProjectListItem,
  ProjectSettingsValues,
  ProjectSettingsView,
  RepoListResult,
  SetProjectsResult,
} from '../api/settings.ts';
import type { IssueConfig } from '../config/issue.ts';
import type { Settings } from '../setting/settings.ts';
import { isWebAddress } from './doc-paths.ts';
import type { Project } from './github-repos.ts';
import { type MergeMethod, readProjectSettings } from './project-settings.ts';
import type { BranchBasis } from './projects-branches.ts';
import { ProjectsContext, type ProjectsGitHub } from './projects-context.ts';
import type { AddResult } from './projects-list.ts';
import type { PolicyChangeVia, ProjectPolicyChange, ProjectSettingsInput } from './projects-policy.ts';
import type { OwnRepo } from './projects-repos.ts';
import type { IssueSessionStore } from './session-store.ts';

export type { ProjectListItem } from '../api/settings.ts';
export type { RejectedPath, RepoListItem, RepoListResult, SetProjectsResult } from '../api/settings.ts';

/**
 * 이슈 에이전트 대상 프로젝트: 목록(`bot_setting.projects`)·추가·삭제, 경로 해석(마지막 세그먼트 허용),
 * GitHub 저장소 조회 캐시(10분), 화면 「GitHub에서 고르기」의 내 저장소 목록·일괄 저장. Java `IssueProjects` 와 같은 뜻이다.
 * 프로젝트 설정(`issue/project-settings.ts`)의 개발·배포 브랜치 해석·새 프로젝트의 개발 브랜치 감지·저장도 여기서 한다.
 *
 * 목록을 고치는 메서드(`addProjectChecked`·`removeProject`·`setProjects`·`mergeProjects`)와 프로젝트 설정을 고치는 메서드
 * (`saveSettings`·`mergeBranchSettings`)는 GitHub 확인(`await`)을 사이에 둔 읽기-고치기-쓰기라 한 줄로 세워 차례로 돌린다
 * (Java 의 `synchronized` 자리). 그래서 모두 Promise 를 돌려준다.
 */
export class IssueProjects {
  readonly #c: ProjectsContext;

  constructor(
    config: Pick<IssueConfig, 'projects' | 'label'>,
    github: ProjectsGitHub,
    settings: Pick<Settings, 'get' | 'set'>,
    sessions: Pick<IssueSessionStore, 'findActiveAll'>,
    now: () => number = Date.now,
  ) {
    this.#c = new ProjectsContext(config, github, settings, sessions, now);
  }

  /** 토큰이 바뀌었다: 기억한 저장소 정보와 목록을 버린다. */
  forget(): void {
    this.#c.forget();
  }

  setOnAdded(onAdded: () => void): void {
    this.#c.setOnAdded(onAdded);
  }

  /** 자세한 것은 `ProjectsContext.setOnPolicyChange` 에 있다. */
  setOnPolicyChange(fn: (changes: readonly ProjectPolicyChange[], via: PolicyChangeVia) => void): void {
    this.#c.setOnPolicyChange(fn);
  }

  /** 입력 경로를 대상 프로젝트의 정규 경로로 푼다(대소문자 무시, `repo` 처럼 마지막 세그먼트만 줘도 된다). */
  resolveProject(path: string | null | undefined): string | null {
    return this.#c.resolveProject(path);
  }

  /** 저장소 정보. 성공한 조회를 10분 기억하고, 지난 뒤 다시 읽기가 실패하면 지난 값을 쓴다 (GitHub 가 잠깐 안 될 때 진행 중 세션이 멈추지 않게). */
  project(path: string): Promise<Project> {
    return this.#c.project(path);
  }

  /** 대상 프로젝트 목록(저장된 값 우선, 없으면 `ISSUE_PROJECTS`). */
  projects(): string[] {
    return this.#c.projects();
  }

  /** 대상 프로젝트 현황(관리 화면). */
  projectList(): Promise<ProjectListItem[]> {
    return this.#c.list.projectList();
  }

  /** 대상 프로젝트 추가: GitHub 에서 조회해 실제 경로(full_name)로 맞춰 저장한다. */
  addProject(path: string | null | undefined): Promise<string> {
    return this.#c.list.addProject(path);
  }

  /** 대상 프로젝트 추가(존재·개인 소유·상한 검사 한 곳). */
  addProjectChecked(path: string | null | undefined, scan: boolean): Promise<AddResult> {
    return this.#c.list.addProjectChecked(path, scan);
  }

  /** 내 저장소 목록(`repoList(false)` — 60초 캐시를 함께 쓴다, 새 GitHub 호출 경로 없음)에서 `path` 를 대소문자 무시로 찾는다. */
  findOwnRepo(path: string): Promise<OwnRepo> {
    return this.#c.repos.findOwnRepo(path);
  }

  /** 대상 프로젝트 삭제. 진행 중·대기 중 세션은 건드리지 않는다(끝까지 진행). */
  removeProject(path: string | null | undefined): Promise<string> {
    return this.#c.list.removeProject(path);
  }

  /** 내 GitHub 저장소 목록(화면 「GitHub에서 고르기」). */
  repoList(refresh: boolean): Promise<RepoListResult> {
    return this.#c.repos.repoList(refresh);
  }

  /** 대상 프로젝트를 보낸 묶음으로 한 번에 바꾼다. */
  setProjects(wanted: readonly (string | null | undefined)[] | null | undefined): Promise<SetProjectsResult> {
    return this.#c.list.setProjects(wanted);
  }

  /** 구성 묶음 가져오기용: 기존 대상 ∪ 들어온 대상. 기존 대상은 지우지 않고, 새로 들어오는 것만 `setProjects` 와 같은 규칙으로 확인한다(표기·GitHub 확인·개인 저장소). */
  mergeProjects(incoming: readonly (string | null | undefined)[] | null | undefined): Promise<string> {
    return this.#c.list.mergeProjects(incoming);
  }

  /** 저장된 프로젝트 설정(대소문자 무시). */
  settingsOf(path: string): ProjectSettingsValues {
    return this.#c.settingsOf(path);
  }

  /** 프로젝트 설정의 검사 명령(없으면 null — 검증은 `.env` 의 `ISSUE_VERIFY_COMMANDS`·자동 감지로). */
  verifyCommand(path: string): string | null {
    return this.#c.settingsOf(path).verifyCommand ?? null;
  }

  /** 프로젝트 설정의 참고 문서 경로(없으면 빈 목록). */
  docPaths(path: string): readonly string[] {
    return this.#c.settingsOf(path).docPaths ?? [];
  }

  /** 모든 프로젝트의 참고 문서에 적은 웹 주소. */
  webDocAddresses(): string[] {
    return Object.values(readProjectSettings(this.#c.settings)).flatMap((v) => (v.docPaths ?? []).filter(isWebAddress));
  }

  /** 프로젝트 설정의 코드 관례(없으면 빈 글). */
  conventions(path: string): string {
    return this.#c.settingsOf(path).conventions ?? '';
  }

  /** 공식 문서 조회를 허용하는가(프로젝트 설정, 기본 허용). */
  docLookup(path: string): boolean {
    return this.#c.settingsOf(path).docLookupOff !== true;
  }

  /** 검사 관문을 켰는가(프로젝트 설정, 기본 꺼짐). */
  checkGate(path: string): boolean {
    return this.#c.settingsOf(path).checkGate === true;
  }

  /** 프로젝트 설정의 병합 방식(없으면 null = auto — 저장소가 허용하는 것 중 merge → squash → rebase, `pickMethod`). */
  mergeMethod(path: string): MergeMethod | null {
    return this.#c.settingsOf(path).mergeMethod ?? null;
  }

  /** 개발 = 배포(또는 개발 브랜치를 정하지 않은) 저장소에서도 자동 병합하는가(프로젝트 설정, 기본 꺼짐 — 3.7.0). */
  autoMergeDeploy(path: string): boolean {
    return this.#c.settingsOf(path).autoMergeDeploy === true;
  }

  /** 자동 병합 관문이 읽는 개발·배포 브랜치: `devBranch`·`deployBranch` 와 같은 값에 「저장된 값인가 / 찾아낸 값인가」를 붙인다. */
  branchBasis(path: string): Promise<BranchBasis> {
    return this.#c.branches.branchBasis(path);
  }

  /** 개발 브랜치: 설정, 없으면 저장소 기본 브랜치. 보통 작업이 갈라지고 PR 을 올리는 곳. */
  devBranch(path: string): Promise<string> {
    return this.#c.branches.devBranch(path);
  }

  /** 배포 브랜치: 설정, 없으면 기본 브랜치가 main·master 면 그것, 아니면 main → master → 기본 브랜치 (찾은 값은 10분 기억, 다시 찾기가 실패하면 지난 값). */
  deployBranch(path: string): Promise<string> {
    return this.#c.branches.deployBranch(path);
  }

  /** 개발 브랜치를 정하지 않은 프로젝트에 develop·dev 가 있으면 그 이름(화면의 「개발 브랜치로 쓰기」 제안). */
  suggestDevBranch(path: string): Promise<string | null> {
    return this.#c.branches.suggestDevBranch(path);
  }

  /** 화면의 프로젝트 설정 칸(대상 프로젝트만). */
  settingsView(path: string, envCommand: (path: string) => string | null): Promise<ProjectSettingsView> {
    return this.#c.policy.settingsView(path, envCommand);
  }

  /** 프로젝트 설정 저장(대상 프로젝트만). */
  saveSettings(path: string | null | undefined, input: ProjectSettingsInput): Promise<ActionResult> {
    return this.#c.policy.saveSettings(path, input);
  }

  /** 구성 묶음 내보내기: 프로젝트마다 개발·배포 브랜치와 병합 방식(§6-4). */
  branchSettings(): Record<string, ProjectBranchSettings> {
    return this.#c.policy.branchSettings();
  }

  /** 구성 묶음 가져오기: 대상 프로젝트 항목의 개발·배포 브랜치와 병합 방식만 합친다(브랜치는 이름 검사 + 원격에 있는지 확인, 병합 방식은 merge·squash·rebase 만, 검사 명령은 무시). */
  mergeBranchSettings(incoming: unknown): Promise<string | null> {
    return this.#c.policy.mergeBranchSettings(incoming);
  }
}
