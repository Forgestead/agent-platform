import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { ActionResult } from '../api/common.ts';
import type { ProjectBranchSettings, ProjectSettingsValues, ProjectSettingsView } from '../api/settings.ts';
import { parseDocPaths } from './doc-paths.ts';
import { GitHubError } from './github-shared.ts';
import {
  CONVENTIONS_MAX,
  type MergeMethod,
  readProjectSettings,
  sameProject as same,
  trimProjectPath as trimSlashes,
  validMergeMethod,
  validVerifyCommand,
  writeProjectSettings,
} from './project-settings.ts';
import type { ProjectsContext } from './projects-context.ts';
import { MAX_REQUEST_PATHS } from './projects-list.ts';

/** 프로젝트 설정 저장 요청. null·없음 = 그대로, 빈 글 = 지움(개발 = 기본 브랜치, 배포 = 자동, 검사 = .env·자동 감지, 병합 방식 = auto). */
export interface ProjectSettingsInput {
  readonly devBranch?: string | null;
  readonly deployBranch?: string | null;
  readonly verifyCommand?: string | null;
  /** merge·squash·rebase, 또는 auto(빈 글과 같다 — 지움) */
  readonly mergeMethod?: string | null;
  /** 개발 = 배포인 저장소에서도 자동 병합(3.7.0). null·없음 = 그대로. 화면에서만 바꾼다(라우트가 `fromPage` 를 본다) */
  readonly autoMergeDeploy?: boolean | null;
  /** 참고 문서 경로(한 줄에 하나). PC 폴더를 읽기로 여는 값이라 화면에서만 바꾼다(라우트가 `fromPage` 를 본다) */
  readonly docPaths?: string | null;
  /** 검사 관문. 저장소의 스크립트를 돌리게 하는 값이라 화면에서만 바꾼다(라우트가 `fromPage` 를 본다) */
  readonly checkGate?: boolean | null;
  /** 코드 관례. 모든 이슈 세션이 따르는 지침이라 화면에서만 바꾼다(라우트가 `fromPage` 를 본다) */
  readonly conventions?: string | null;
  /** 공식 문서 조회를 끔. 검색어가 밖으로 나가는 값이라 화면에서만 바꾼다(라우트가 `fromPage` 를 본다) */
  readonly docLookupOff?: boolean | null;
}

/** 프로젝트 설정이 어디서 바뀌었나: 화면 저장(`saveSettings`) · 구성 묶음 가져오기(`mergeBranchSettings`) · 개발 브랜치 자동 감지(프로젝트를 더할 때). */
export type PolicyChangeVia = 'settings' | 'bundle' | 'detect';

/**
 * 자동 병합 관문을 약하게 만들 수 있는 프로젝트 설정 변경 — 값이 실제로 바뀐 것만(`setOnPolicyChange`). 개발·배포 브랜치(관문 1 이 견준다),
 * 검사 명령(CI 없는 PR 의 「검사 명령 통과」를 만든다), 「배포 브랜치로도 자동 병합」을 켬, 검사 관문을 끔. `changes` 는 사람이 읽는 「무엇 → 무엇」 조각
 * (브랜치 이름만 — 검사 명령의 글은 싣지 않는다).
 */
export interface ProjectPolicyChange {
  readonly project: string;
  readonly changes: readonly string[];
}

/** 앞뒤 프로젝트 설정에서 관문에 닿는 변경을 「무엇 → 무엇」 조각으로(순수 함수). 바뀐 것이 없으면 빈 목록. */
export function projectPolicyChanges(before: ProjectSettingsValues, after: ProjectSettingsValues): string[] {
  const out: string[] = [];
  if (before.devBranch !== after.devBranch) {
    out.push(`개발 브랜치 ${before.devBranch ?? '(기본 브랜치)'} → ${after.devBranch ?? '(기본 브랜치)'}`);
  }
  if (before.deployBranch !== after.deployBranch) {
    out.push(`배포 브랜치 ${before.deployBranch ?? '(자동)'} → ${after.deployBranch ?? '(자동)'}`);
  }
  if (before.verifyCommand !== after.verifyCommand) {
    out.push(
      before.verifyCommand === undefined
        ? '검사 명령 정함'
        : after.verifyCommand === undefined
          ? '검사 명령 지움(.env·자동 감지로)'
          : '검사 명령 바뀜',
    );
  }
  if (before.autoMergeDeploy !== true && after.autoMergeDeploy === true) {
    out.push('배포 브랜치로도 자동 병합 꺼짐 → 켬');
  }
  if (before.checkGate === true && after.checkGate !== true) {
    out.push('자동 검사 켬 → 꺼짐');
  }
  return out;
}

/** 프로젝트 설정 보기와 저장. */
export class ProjectsPolicy {
  readonly #c: ProjectsContext;

  constructor(c: ProjectsContext) {
    this.#c = c;
  }

  /** 화면의 프로젝트 설정 칸(대상 프로젝트만). GitHub 조회가 실패하면 저장값과 `error` 만. */
  async settingsView(path: string, envCommand: (path: string) => string | null): Promise<ProjectSettingsView> {
    const wanted = trimSlashes(path);
    const target = this.#c.projects().find((c) => same(c, wanted));
    if (target === undefined) {
      return {
        path: wanted,
        saved: {},
        defaultBranch: null,
        devBranch: null,
        deployBranch: null,
        suggestDev: null,
        envVerifyCommand: null,
        error: '대상 프로젝트가 아닙니다.',
        mergeMethod: null,
        autoMergeDeploy: false,
        devBranchSaved: false,
        deployGuessed: false,
      };
    }
    const saved = this.#c.settingsOf(target);
    const env = envCommand(target);
    try {
      const p = await this.#c.project(target);
      return {
        path: target,
        saved,
        defaultBranch: p.defaultBranch,
        devBranch: saved.devBranch ?? p.defaultBranch,
        deployBranch: await this.#c.branches.deployBranch(target),
        suggestDev: await this.#c.branches.suggestDevBranch(target),
        envVerifyCommand: env,
        error: null,
        mergeMethod: saved.mergeMethod ?? null,
        autoMergeDeploy: saved.autoMergeDeploy === true,
        devBranchSaved: saved.devBranch !== undefined,
        deployGuessed: saved.deployBranch === undefined,
      };
    } catch (e) {
      return {
        path: target,
        saved,
        defaultBranch: null,
        devBranch: saved.devBranch ?? null,
        deployBranch: saved.deployBranch ?? null,
        suggestDev: null,
        envVerifyCommand: env,
        error: `GitHub에서 저장소 정보를 불러오지 못했습니다: ${e instanceof GitHubError ? e.message : '알 수 없는 오류'}`,
        mergeMethod: saved.mergeMethod ?? null,
        autoMergeDeploy: saved.autoMergeDeploy === true,
        devBranchSaved: saved.devBranch !== undefined,
        deployGuessed: saved.deployBranch === undefined, // 찾지 못했어도 저장값이 없으면 참
      };
    }
  }

  /**
   * 프로젝트 설정 저장(대상 프로젝트만). 브랜치는 저장된 값과 다를 때만 이름 검사 + 원격에 있는지 확인, 검사 명령은 한 줄,
   * 병합 방식은 auto·merge·squash·rebase(auto = 지움).
   * 진행 중인 세션은 시작할 때 정한 기준 브랜치를 그대로 쓴다. 목록 고치기와 같은 줄에 선다(감지·묶음 합치기와 겹치지 않게).
   */
  saveSettings(path: string | null | undefined, input: ProjectSettingsInput): Promise<ActionResult> {
    return this.#c.changes(async () => {
      const wanted = trimSlashes(path);
      const target = this.#c.projects().find((c) => same(c, wanted));
      if (target === undefined) {
        return { ok: false, result: `'${wanted}'는 대상 프로젝트가 아닙니다.` };
      }
      const changes: Partial<Record<'devBranch' | 'deployBranch' | 'verifyCommand' | 'mergeMethod', string | null>> = {};
      const saved = this.#c.settingsOf(target);
      for (const key of ['devBranch', 'deployBranch'] as const) {
        const raw = input[key];
        if (raw == null) {
          continue;
        }
        const name = raw.trim();
        if (name === '') {
          changes[key] = null;
          continue;
        }
        if (name === saved[key]) {
          // 저장된 값 그대로(화면은 칸을 모두 보낸다): 원격에 다시 묻지 않는다 — GitHub 가 안 될 때도 검사 명령만 바꿀 수 있게
          changes[key] = name;
          continue;
        }
        const problem = await this.#c.branches.branchProblem(target, name);
        if (problem !== null) {
          return { ok: false, result: problem };
        }
        changes[key] = name;
      }
      if (input.verifyCommand != null) {
        const cmd = input.verifyCommand.trim();
        if (cmd !== '' && !validVerifyCommand(cmd)) {
          return { ok: false, result: '검사 명령은 한 줄, 500자까지입니다.' };
        }
        changes.verifyCommand = cmd === '' ? null : cmd;
      }
      if (input.mergeMethod != null) {
        const m = input.mergeMethod.trim().toLowerCase();
        if (m !== '' && m !== 'auto' && !validMergeMethod(m)) {
          return { ok: false, result: '병합 방식은 auto·merge·squash·rebase 중 하나입니다.' };
        }
        changes.mergeMethod = m === '' || m === 'auto' ? null : m;
      }
      let docPaths: readonly string[] | undefined;
      if (input.docPaths != null) {
        try {
          docPaths = parseDocPaths(input.docPaths);
        } catch (e) {
          if (e instanceof InputError) {
            return { ok: false, result: e.message };
          }
          throw e;
        }
      }
      const conventions = input.conventions?.replaceAll('\r\n', '\n').trim();
      if (conventions !== undefined && conventions.length > CONVENTIONS_MAX) {
        return {
          ok: false,
          result: `코드 관례는 ${CONVENTIONS_MAX.toLocaleString()}자까지 저장할 수 있습니다(지금 ${conventions.length.toLocaleString()}자).`,
        };
      }
      const deployChange = input.autoMergeDeploy ?? undefined;
      const gate = input.checkGate ?? undefined;
      const lookupOff = input.docLookupOff ?? undefined;
      const changed = [
        ...Object.keys(changes),
        ...(deployChange === undefined ? [] : ['autoMergeDeploy']),
        ...(docPaths === undefined ? [] : ['docPaths']),
        ...(gate === undefined ? [] : ['checkGate']),
        ...(conventions === undefined ? [] : ['conventions']),
        ...(lookupOff === undefined ? [] : ['docLookupOff']),
      ];
      if (changed.length === 0) {
        return { ok: false, result: '바꿀 값이 없습니다.' };
      }
      // 브랜치 확인(await) 뒤에 다시 읽는다
      const cur = this.#c.settingsOf(target);
      const pick = (key: keyof typeof changes): string | undefined => (key in changes ? (changes[key] ?? undefined) : cur[key]);
      writeProjectSettings(this.#c.settings, target, {
        devBranch: pick('devBranch'),
        deployBranch: pick('deployBranch'),
        verifyCommand: pick('verifyCommand'),
        mergeMethod: pick('mergeMethod'), // 검사는 writeProjectSettings 가 한 번 더 한다
        autoMergeDeploy: deployChange ?? cur.autoMergeDeploy,
        docPaths: docPaths ?? cur.docPaths,
        checkGate: gate ?? cur.checkGate,
        conventions: conventions ?? cur.conventions,
        docLookupOff: lookupOff ?? cur.docLookupOff,
      });
      this.#c.deployCache.delete(target.toLowerCase());
      log.info(`프로젝트 설정 저장: ${target} (${changed.join(', ')})`);
      // 쓴 값(검사를 지난 것)으로 견준다 — 같은 값을 다시 보낸 저장은 알리지 않는다
      const policy = projectPolicyChanges(cur, this.#c.settingsOf(target));
      if (policy.length > 0) {
        this.#c.onPolicyChange([{ project: target, changes: policy }], 'settings');
      }
      return {
        ok: true,
        result: `${target} 설정을 저장했습니다. 다음에 시작하는 세션부터 적용됩니다(진행 중인 세션은 시작할 때의 기준 브랜치를 씁니다).`,
      };
    });
  }

  /** 구성 묶음 내보내기: 프로젝트마다 개발·배포 브랜치와 병합 방식(§6-4). 검사 명령은 싣지 않는다 — 가져오기가 곧 셸 명령 실행이 된다. */
  branchSettings(): Record<string, ProjectBranchSettings> {
    const out: Record<string, ProjectBranchSettings> = {};
    for (const [path, v] of Object.entries(readProjectSettings(this.#c.settings))) {
      const b: { devBranch?: string; deployBranch?: string; mergeMethod?: MergeMethod } = {};
      if (v.devBranch !== undefined) {
        b.devBranch = v.devBranch;
      }
      if (v.deployBranch !== undefined) {
        b.deployBranch = v.deployBranch;
      }
      if (v.mergeMethod !== undefined) {
        b.mergeMethod = v.mergeMethod;
      }
      if (Object.keys(b).length > 0) {
        out[path] = b;
      }
    }
    return out;
  }

  /**
   * 구성 묶음 가져오기: 대상 프로젝트 항목의 개발·배포 브랜치와 병합 방식만 합친다(브랜치는 이름 검사 + 원격에 있는지 확인,
   * 병합 방식은 merge·squash·rebase 만, 검사 명령은 무시). 틀린 값이 하나라도 있으면 그 항목을 통째로 거부한다.
   * 받을 것이 없으면(빈 객체·모양이 다름) null, 아니면 「프로젝트 설정 N · 거부 M」.
   */
  mergeBranchSettings(incoming: unknown): Promise<string | null> {
    return this.#c.changes(async () => {
      if (incoming === null || typeof incoming !== 'object' || Array.isArray(incoming)) {
        return null;
      }
      const entries = Object.entries(incoming as Record<string, unknown>);
      if (entries.length === 0) {
        return null;
      }
      const targets = this.#c.projects();
      let applied = 0;
      let rejected = Math.max(0, entries.length - MAX_REQUEST_PATHS);
      for (const [raw, value] of entries.slice(0, MAX_REQUEST_PATHS)) {
        const target = targets.find((c) => same(c, trimSlashes(raw)));
        const wanted = target === undefined ? null : await this.#checkedBundleEntry(target, value);
        if (target === undefined || wanted === null) {
          rejected++;
          continue;
        }
        // 브랜치 확인(await) 뒤에 지금 값을 다시 읽어 합친다
        const before = this.#c.settingsOf(target);
        writeProjectSettings(this.#c.settings, target, { ...before, ...wanted });
        this.#c.deployCache.delete(target.toLowerCase());
        applied++;
        const changes = projectPolicyChanges(before, this.#c.settingsOf(target));
        if (changes.length > 0) {
          // 항목마다 바로(다음 항목의 브랜치 확인 await 앞에서) — 쓴 값과 정책 시각 사이에 관문의 동기 구간이 끼지 않게
          this.#c.onPolicyChange([{ project: target, changes }], 'bundle');
        }
      }
      if (applied > 0) {
        log.info(`구성 묶음 가져오기: 프로젝트 설정 ${applied}개, 거부 ${rejected}개`);
      }
      return `프로젝트 설정 ${applied} · 거부 ${rejected}`;
    });
  }

  /** 묶음의 한 항목에서 개발·배포 브랜치와 병합 방식만 꺼내 검사한다. 하나라도 틀리거나 원격에 없으면(받을 것이 없어도) null. */
  async #checkedBundleEntry(path: string, value: unknown): Promise<ProjectBranchSettings | null> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    const v = value as Record<string, unknown>;
    const out: { devBranch?: string; deployBranch?: string; mergeMethod?: MergeMethod } = {};
    if (v.mergeMethod !== undefined && v.mergeMethod !== null) {
      if (!validMergeMethod(v.mergeMethod)) {
        return null; // 원격에 묻기 전에 거른다
      }
      out.mergeMethod = v.mergeMethod;
    }
    for (const key of ['devBranch', 'deployBranch'] as const) {
      const b = v[key];
      if (b === undefined || b === null) {
        continue;
      }
      if (typeof b !== 'string' || (await this.#c.branches.branchProblem(path, b.trim())) !== null) {
        return null;
      }
      out[key] = b.trim();
    }
    return Object.keys(out).length === 0 ? null : out;
  }
}
