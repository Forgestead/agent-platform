import { log } from '@forgestead/agent-core/log.ts';

import { GitHubError } from './github-shared.ts';
import { validBranchName, writeProjectSettings } from './project-settings.ts';
import type { ProjectsContext } from './projects-context.ts';
import { PROJECT_CACHE_MS } from './projects-store.ts';

/** 새로 추가한 프로젝트에서 개발 브랜치로 찾아볼 이름(차례대로). 기본 브랜치에 닿으면 멈춘다. */
export const DEV_BRANCH_CANDIDATES: readonly string[] = ['develop', 'dev'];

/** 배포 브랜치를 정하지 않았을 때 찾아볼 이름(차례대로, 없으면 기본 브랜치). 기본 브랜치가 이 중 하나면 찾지 않고 그것을 쓴다. */
export const DEPLOY_BRANCH_CANDIDATES: readonly string[] = ['main', 'master'];

/** 관문이 읽는 개발·배포 브랜치(`IssueProjects.branchBasis`): 값과 함께 「프로젝트 설정에 저장된 값인가 / 찾아낸 값인가」. */
export interface BranchBasis {
  /** 개발 브랜치(저장값, 없으면 저장소 기본 브랜치) */
  readonly dev: string;
  /** 개발 브랜치가 프로젝트 설정에 저장돼 있다(사람이 저장했거나 프로젝트를 더할 때 develop·dev 를 찾아 적었다) */
  readonly devSaved: boolean;
  /** 배포 브랜치(저장값, 없으면 `deployBranch` 가 찾은 값) */
  readonly deploy: string;
  /** 배포 브랜치가 저장값이 아니라 찾아낸 값이다 */
  readonly deployGuessed: boolean;
}

/** 개발, 배포 브랜치 해석과 감지. */
export class ProjectsBranches {
  readonly #c: ProjectsContext;

  constructor(c: ProjectsContext) {
    this.#c = c;
  }

  /**
   * 자동 병합 관문이 읽는 개발·배포 브랜치: `devBranch`·`deployBranch` 와 같은 값에 「저장된 값인가 / 찾아낸 값인가」를 붙인다.
   * 저장소 정보·배포 브랜치 찾기를 읽지 못하면 던진다(`deployBranch` 와 같다 — 지난 값이 있으면 그것) — 관문은 그것을 걸림으로 읽는다.
   * 기본 브랜치로 조용히 물러서지 않는다. 둘 다 저장돼 있으면 GitHub 를 부르지 않는다.
   */
  async branchBasis(path: string): Promise<BranchBasis> {
    const saved = this.#c.settingsOf(path);
    const dev = saved.devBranch ?? (await this.#c.project(path)).defaultBranch;
    const deploy = saved.deployBranch ?? (await this.deployBranch(path));
    return { dev, devSaved: saved.devBranch !== undefined, deploy, deployGuessed: saved.deployBranch === undefined };
  }

  /** 개발 브랜치: 설정, 없으면 저장소 기본 브랜치. 보통 작업이 갈라지고 PR 을 올리는 곳. */
  async devBranch(path: string): Promise<string> {
    return this.#c.settingsOf(path).devBranch ?? (await this.#c.project(path)).defaultBranch;
  }

  /**
   * 배포 브랜치: 설정, 없으면 기본 브랜치가 main·master 면 그것, 아니면 main → master → 기본 브랜치
   * (찾은 값은 10분 기억, 다시 찾기가 실패하면 지난 값). hotfix 가 쓴다.
   * 기본 브랜치가 master 인 저장소에 옛 main 이 남아 있어도 main 으로 가지 않게 기본 브랜치를 먼저 본다.
   */
  async deployBranch(path: string): Promise<string> {
    const saved = this.#c.settingsOf(path).deployBranch;
    if (saved !== undefined) {
      return saved;
    }
    const p = await this.#c.project(path);
    const key = p.path.toLowerCase();
    const hit = this.#c.deployCache.get(key);
    if (hit !== undefined && this.#c.now() - hit.at < PROJECT_CACHE_MS) {
      return hit.branch;
    }
    try {
      let branch = p.defaultBranch;
      if (!DEPLOY_BRANCH_CANDIDATES.includes(p.defaultBranch)) {
        for (const name of DEPLOY_BRANCH_CANDIDATES) {
          if (await this.#c.github.branchExists(p.path, name)) {
            branch = name;
            break;
          }
        }
      }
      this.#c.deployCache.set(key, { at: this.#c.now(), branch });
      return branch;
    } catch (e) {
      if (hit !== undefined) {
        return hit.branch;
      }
      throw e;
    }
  }

  /** 개발 브랜치를 정하지 않은 프로젝트에 develop·dev 가 있으면 그 이름(화면의 「개발 브랜치로 쓰기」 제안). 기본 브랜치에 닿으면 null. */
  async suggestDevBranch(path: string): Promise<string | null> {
    if (this.#c.settingsOf(path).devBranch !== undefined) {
      return null;
    }
    const p = await this.#c.project(path);
    for (const name of DEV_BRANCH_CANDIDATES) {
      if (name === p.defaultBranch) {
        return null;
      }
      if (await this.#c.github.branchExists(p.path, name)) {
        return name;
      }
    }
    return null;
  }

  /**
   * 새로 추가한 프로젝트의 개발 브랜치 감지: develop → dev 순으로 원격에 있는지 보고, 있으면 설정에 적는다.
   * 기본 브랜치에 닿거나 못 찾으면 적지 않는다(없을 때의 값이 기본 브랜치라 같다). 이미 적힌 값(빼 둔 뒤 다시 넣은 프로젝트)은 덮지 않는다.
   * GitHub 가 실패해도 추가는 그대로 둔다(경고만). 돌려주는 값: 적은 이름 또는 null. `changes` 줄 안에서만 부른다.
   */
  async detectDevBranch(path: string): Promise<string | null> {
    if (this.#c.settingsOf(path).devBranch !== undefined) {
      return null;
    }
    let found: string | null = null;
    try {
      const p = await this.#c.project(path);
      for (const name of DEV_BRANCH_CANDIDATES) {
        if (name === p.defaultBranch) {
          break;
        }
        if (await this.#c.github.branchExists(p.path, name)) {
          found = name;
          break;
        }
      }
    } catch (e) {
      // GitHub 가 준 실패만 문구를 싣는다(그 밖의 오류 글에는 무엇이 섞였는지 알 수 없다)
      log.warn(`개발 브랜치 감지 실패 ${path} — 기본 브랜치를 씁니다: ${e instanceof GitHubError ? e.message : '알 수 없는 오류'}`);
      return null;
    }
    // 확인(await) 뒤에 다시 본다
    if (found === null || this.#c.settingsOf(path).devBranch !== undefined) {
      return null;
    }
    writeProjectSettings(this.#c.settings, path, { ...this.#c.settingsOf(path), devBranch: found });
    log.info(`개발 브랜치 자동 감지: ${path} → ${found}`);
    // 개발 브랜치가 바뀌었다(기본 브랜치 → 찾은 것) — 정책 시각만 올린다(빼 둔 뒤 다시 넣은 저장소에 남은 세션이 있을 수 있다)
    this.#c.onPolicyChange([{ project: path, changes: [`개발 브랜치 (기본 브랜치) → ${found}`] }], 'detect');
    return found;
  }

  /** 브랜치 이름을 검사하고 원격에 있는지 본다. 받을 수 있으면 null, 아니면 사람이 읽는 까닭. */
  async branchProblem(path: string, name: string): Promise<string | null> {
    if (!validBranchName(name)) {
      return `브랜치 이름이 올바르지 않습니다: ${name}`;
    }
    try {
      return (await this.#c.github.branchExists(path, name)) ? null : `${path} 에 '${name}' 브랜치가 없습니다.`;
    } catch (e) {
      return `브랜치를 확인하지 못했습니다: ${e instanceof GitHubError ? e.message : '알 수 없는 오류'}`;
    }
  }
}
