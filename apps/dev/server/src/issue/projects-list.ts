import { log } from '@forgestead/agent-core/log.ts';

import type { ProjectListItem, RejectedPath, SetProjectsResult } from '../api/settings.ts';
import type { Project } from './github-repos.ts';
import { GitHubError } from './github-shared.ts';
import { sameProject as same, trimProjectPath as trimSlashes } from './project-settings.ts';
import type { ProjectsContext } from './projects-context.ts';
import { messageOf, validPath, writeIssueProjects } from './projects-store.ts';
import { sessionRef } from './session.ts';

/** 대상 프로젝트 상한. */
export const MAX_PROJECTS = 50;

/** 일괄 저장 요청의 path 원소 수 상한(대상 상한의 두 배). 넘으면 표기 검사 전에 거부한다. */
export const MAX_REQUEST_PATHS = MAX_PROJECTS * 2;

export const ORG_REJECTED = '조직 저장소는 대상으로 할 수 없습니다.';

/**
 * `addProjectChecked` 의 결과. `added` = 이번 호출로 목록에 넣었음, `present` = 호출 뒤 목록에 있음(이미 있었던 경우 포함).
 * 부르는 쪽이 문구를 뜯어 보지 않고 성공을 구조로 판정하게 한다.
 */
export interface AddResult {
  readonly added: boolean;
  readonly present: boolean;
  readonly message: string;
}

/** 대상 목록 고치기: 추가, 삭제, 일괄 저장, 구성 묶음 합치기. */
export class ProjectsList {
  readonly #c: ProjectsContext;

  constructor(c: ProjectsContext) {
    this.#c = c;
  }

  /** 대상 프로젝트 현황(관리 화면). 항목: path, id·webUrl·defaultBranch(조회 성공 시) 또는 error. */
  async projectList(): Promise<ProjectListItem[]> {
    const out: ProjectListItem[] = [];
    // 차례로 묻는다(Java 와 같다) — 캐시가 빈 첫 조회에서 대상 수만큼의 호출이 한꺼번에 나가지 않게
    for (const path of this.#c.projects()) {
      try {
        const p = await this.#c.project(path);
        out.push({ path, id: p.id, webUrl: p.webUrl, defaultBranch: p.defaultBranch });
      } catch (e) {
        out.push({ path, error: messageOf(e) });
      }
    }
    return out;
  }

  /** 대상 프로젝트 추가: GitHub 에서 조회해 실제 경로(full_name)로 맞춰 저장한다. 돌려주는 값: 결과 문구. */
  async addProject(path: string | null | undefined): Promise<string> {
    return (await this.addProjectChecked(path, true)).message;
  }

  /**
   * 대상 프로젝트 추가(존재·개인 소유·상한 검사 한 곳). `scan=false` 면 추가 뒤 스캔을 걸지 않는다 —
   * 부르는 쪽이 직접 시작한 뒤 스캔을 걸어 두 경로가 같은 이슈를 두고 겹치지 않게 할 때 쓴다.
   */
  addProjectChecked(path: string | null | undefined, scan: boolean): Promise<AddResult> {
    return this.#c.changes(async () => {
      const p = trimSlashes(path);
      if (p === '' || !p.includes('/')) {
        return { added: false, present: false, message: '프로젝트 경로는 owner/repo 형식이어야 합니다.' };
      }
      let gp: Project;
      try {
        gp = await this.#c.github.project(p);
      } catch (e) {
        return { added: false, present: false, message: `GitHub 에서 '${p}' 를 찾지 못했습니다: ${messageOf(e)}` };
      }
      const cur = this.#c.projects();
      if (cur.some((c) => same(c, gp.path))) {
        return { added: false, present: true, message: `${gp.path} 는 이미 대상 프로젝트입니다.` };
      }
      if (!isUserOwned(gp)) {
        return { added: false, present: false, message: `${gp.path}: ${ORG_REJECTED}` };
      }
      if (cur.length >= MAX_PROJECTS) {
        return { added: false, present: false, message: `대상 프로젝트는 최대 ${MAX_PROJECTS}개입니다. 먼저 일부를 빼세요.` };
      }
      cur.push(gp.path);
      writeIssueProjects(this.#c.settings, cur);
      this.#c.remember(gp.path, gp);
      log.info(`이슈 에이전트 대상 프로젝트 추가: ${gp.path} (id=${gp.id})`);
      // 스캔보다 먼저 — 첫 세션이 감지한 개발 브랜치에서 갈라지게
      const dev = await this.#c.branches.detectDevBranch(gp.path);
      if (scan) {
        this.#c.onAdded();
      }
      const devNote = dev === null ? '' : ` 개발 브랜치 ${dev}(자동 감지 — 설정에서 바꿀 수 있습니다).`;
      return {
        added: true,
        present: true,
        message: `${gp.path} 를 대상 프로젝트에 추가했습니다.${devNote} 라벨 '${this.#c.config.label}' 이슈를 바로 스캔합니다. (현재 ${cur.length}개)`,
      };
    });
  }

  /**
   * 대상 프로젝트 삭제. 진행 중·대기 중 세션은 건드리지 않는다(끝까지 진행). 새 이슈 스캔·수동 시작만 막힌다.
   * 안에서 기다리는 것은 없지만, 진행 중인 추가·일괄 저장 뒤에 차례를 지키려고 같은 줄에 선다(그래서 Promise).
   */
  removeProject(path: string | null | undefined): Promise<string> {
    return this.#c.changes(async () => {
      const p = trimSlashes(path);
      const cur = this.#c.projects();
      const hit = cur.find((c) => same(c, p));
      if (hit === undefined) {
        return `'${p}' 는 대상 프로젝트가 아닙니다: [${cur.join(', ')}]`;
      }
      const rest = cur.filter((c) => c !== hit);
      writeIssueProjects(this.#c.settings, rest);
      this.#c.projectCache.delete(hit);
      log.info(`이슈 에이전트 대상 프로젝트 삭제: ${hit}`);
      const refs = this.#c.sessions
        .findActiveAll()
        .filter((a) => same(hit, a.projectPath))
        .map(sessionRef);
      const note = refs.length === 0 ? '' : ` 진행 중인 ${refs.join(', ')} 는 끝까지 진행됩니다(필요하면 중단).`;
      return `${hit} 를 대상 프로젝트에서 뺐습니다. (현재 ${rest.length}개)${note}`;
    });
  }

  /**
   * 대상 프로젝트를 보낸 묶음으로 한 번에 바꾼다. 새로 들어오는 저장소만 GitHub 에서 확인해 정규 경로로 맞추고, 실패한 것은 `rejected` 로
   * 돌려주며 나머지는 저장한다. 빠진 기존 대상은 `removed`(진행 중 세션은 `removeProject` 처럼 끝까지 진행). 상한 초과면 아무것도 저장하지 않는다.
   * 추가가 있으면 스캔은 한 번만 건다.
   */
  setProjects(wanted: readonly (string | null | undefined)[] | null | undefined): Promise<SetProjectsResult> {
    return this.#c.changes(async () => {
      if (wanted != null && wanted.length > MAX_REQUEST_PATHS) {
        return setResult(
          false,
          `한 번에 보낼 수 있는 저장소는 최대 ${MAX_REQUEST_PATHS}개입니다(${wanted.length}개 받음). 저장하지 않았습니다.`,
          [],
          [],
          [],
        );
      }
      const rejected: RejectedPath[] = [];
      const valid: string[] = [];
      for (const p of distinctRequested(wanted)) {
        if (validPath(p)) {
          valid.push(p);
        } else {
          rejected.push({ path: p, reason: 'owner/repo 형식이 아닙니다.' });
        }
      }
      if (valid.length > MAX_PROJECTS) {
        return setResult(
          false,
          `대상 프로젝트는 최대 ${MAX_PROJECTS}개입니다(${valid.length}개 선택). 저장하지 않았습니다.`,
          [],
          [],
          rejected,
        );
      }
      const before = this.#c.projects();
      const after: string[] = [];
      const added: string[] = [];
      for (const p of valid) {
        const known = before.find((c) => same(c, p));
        if (known !== undefined) {
          addIfAbsent(after, known);
        } else {
          await this.#resolveNew(p, after, added, rejected);
        }
      }
      const removed = before.filter((c) => !after.some((a) => same(a, c)));
      if (added.length > 0 || removed.length > 0) {
        writeIssueProjects(this.#c.settings, after);
        for (const r of removed) {
          this.#c.projectCache.delete(r);
        }
        log.info(
          `이슈 에이전트 대상 프로젝트 일괄 저장: 추가 ${added.length}개, 삭제 ${removed.length}개, 거부 ${rejected.length}개 (현재 ${after.length}개)`,
        );
      }
      if (added.length > 0) {
        for (const a of added) {
          await this.#c.branches.detectDevBranch(a);
        }
        this.#c.onAdded();
      }
      const result =
        `대상 프로젝트 ${after.length}개: 추가 ${added.length} · 삭제 ${removed.length} · 거부 ${rejected.length}` +
        (removed.length === 0 ? '' : ' (진행 중인 세션은 끝까지 진행됩니다)');
      return setResult(true, result, added, removed, rejected);
    });
  }

  /**
   * 구성 묶음 가져오기용: 기존 대상 ∪ 들어온 대상. 기존 대상은 지우지 않고, 새로 들어오는 것만 `setProjects` 와 같은 규칙으로
   * 확인한다(표기·GitHub 확인·개인 저장소). 합계가 상한을 넘으면 목록을 바꾸지 않는다. 추가가 있으면 스캔은 한 번.
   * 돌려주는 값: 가져오기 응답에 실을 한 줄(추가·거부 수, 상한 초과 사실).
   */
  mergeProjects(incoming: readonly (string | null | undefined)[] | null | undefined): Promise<string> {
    return this.#c.changes(async () => {
      if (incoming != null && incoming.length > MAX_REQUEST_PATHS) {
        return `대상 프로젝트 ${incoming.length}개가 한 번에 받을 수 있는 ${MAX_REQUEST_PATHS}개를 넘어 합치지 않았습니다`;
      }
      const rejected: RejectedPath[] = [];
      const before = this.#c.projects();
      const after = [...before];
      const added: string[] = [];
      for (const p of distinctRequested(incoming)) {
        if (before.some((c) => same(c, p))) {
          continue;
        }
        if (validPath(p)) {
          await this.#resolveNew(p, after, added, rejected);
        } else {
          rejected.push({ path: p, reason: 'owner/repo 형식이 아닙니다.' });
        }
      }
      if (after.length > MAX_PROJECTS) {
        return `대상 프로젝트가 합쳐 ${after.length}개가 되어 최대 ${MAX_PROJECTS}개를 넘으므로 합치지 않았습니다(거부 ${rejected.length})`;
      }
      if (added.length > 0) {
        writeIssueProjects(this.#c.settings, after);
        log.info(`구성 묶음 가져오기: 대상 프로젝트 추가 ${added.length}개, 거부 ${rejected.length}개 (현재 ${after.length}개)`);
        for (const a of added) {
          await this.#c.branches.detectDevBranch(a);
        }
        this.#c.onAdded();
      }
      const why = rejected.length === 0 ? '' : ` — ${rejected[0]!.reason}`;
      return `대상 프로젝트 추가 ${added.length} · 거부 ${rejected.length}${why}`;
    });
  }

  /** 새로 들어오는 저장소 하나를 GitHub 에서 확인해 `after`·`added` 에 넣거나 `rejected` 에 사유를 남긴다. */
  async #resolveNew(p: string, after: string[], added: string[], rejected: RejectedPath[]): Promise<void> {
    try {
      const gp = await this.#c.github.project(p);
      if (!isUserOwned(gp)) {
        rejected.push({ path: p, reason: ORG_REJECTED });
        return;
      }
      if (addIfAbsent(after, gp.path)) {
        this.#c.remember(gp.path, gp);
        added.push(gp.path);
      }
    } catch (e) {
      // GitHub 가 준 실패만 문구를 싣는다(그 글에는 토큰이 없다). 그 밖의 오류는 종류를 알 수 없어 고정 문구
      rejected.push({ path: p, reason: e instanceof GitHubError ? e.message : 'GitHub 에서 찾지 못했습니다.' });
    }
  }
}

/** 새 대상 프로젝트는 개인(User) 소유 저장소만 받는다. */
function isUserOwned(project: Project): boolean {
  return project.ownerType === 'User';
}

function setResult(ok: boolean, result: string, added: string[], removed: string[], rejected: RejectedPath[]): SetProjectsResult {
  return { ok, result, added, removed, rejected };
}

/** 대소문자를 무시하고 없을 때만 넣는다. 넣었으면 true. */
function addIfAbsent(list: string[], path: string): boolean {
  if (list.some((c) => same(c, path))) {
    return false;
  }
  list.push(path);
  return true;
}

/** 요청으로 들어온 경로를 다듬어(공백·앞뒤 `/`) 빈 것과 중복(대소문자 무시)을 뺀다. 순서는 들어온 대로. */
function distinctRequested(wanted: readonly (string | null | undefined)[] | null | undefined): string[] {
  const out: string[] = [];
  for (const w of wanted ?? []) {
    const p = trimSlashes(w);
    if (p !== '') {
      addIfAbsent(out, p);
    }
  }
  return out;
}
