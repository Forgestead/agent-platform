import { basename, dirname, join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import type { Crumb, WorkspaceBrowse } from '../api/workspace.ts';
import * as files from './files.ts';
import { browse } from './files-browse.ts';
import { gitDiff } from './files-diff.ts';
import type { WorkspaceContext } from './service-context.ts';
import { isDirectory, messageOf } from './service-shared.ts';
import { DROPPING } from './turns.ts';
import { BYPASS, checkPath, eventId, mcpList, MODES, names, samePath, type Workspace } from './workspace.ts';

export const MAX_WORKSPACES = 50;

export interface SaveInput {
  readonly name?: string | null;
  readonly path: string | null | undefined;
  readonly mode?: string | null;
  /** 실을 MCP 서버 이름(쉼표 구분, 비우면 싣지 않음). */
  readonly mcp?: string | null;
  /** 실을 플랫폼 스킬 이름(쉼표 구분). */
  readonly skills?: string | null;
}

/** 작업 공간 등록과 폴더 고르기, 폴더 안 파일 보기. */
export class WorkspaceFolders {
  readonly #c: WorkspaceContext;

  constructor(c: WorkspaceContext) {
    this.#c = c;
  }

  /** 찾아보기를 시작할 위치: 설정한 기본 폴더 → 사용자 홈. */
  #browseStart(): string {
    const base = this.#c.d.config.baseDir;
    return base !== null && isDirectory(base) ? base : this.#c.home;
  }

  /** 폴더 한 단계(하위 폴더 이름만) + 바로 가기(기본 폴더·홈·바탕 화면·문서·다운로드·등록한 작업 공간의 상위 폴더). */
  browse(dir: string | null | undefined): WorkspaceBrowse {
    this.#c.requireEnabled();
    const start = this.#browseStart();
    const found = browse(dir, start);
    const sc = new Map<string, string>();
    if (start !== this.#c.home) {
      sc.set(start, '기본 폴더');
    }
    sc.set(this.#c.home, '홈');
    for (const [folder, label] of [
      ['Desktop', '바탕 화면'],
      ['Documents', '문서'],
      ['Downloads', '다운로드'],
    ] as const) {
      const p = join(this.#c.home, folder);
      if (isDirectory(p) && !sc.has(p)) {
        sc.set(p, label);
      }
    }
    const all = this.#c.d.store.workspaces();
    for (const w of all) {
      const parent = dirname(w.path);
      if (parent !== w.path && isDirectory(parent) && !sc.has(parent)) {
        sc.set(parent, basename(parent) === '' ? parent : basename(parent));
      }
    }
    const shortcuts: Crumb[] = [...sc].slice(0, 8).map(([path, name]) => ({ name, path }));
    // 지금 위치를 그대로 등록할 수 있는가(루트·홈 자체는 안 된다)
    const cur = found.dir;
    let selectable: boolean;
    let reason: string | undefined;
    try {
      checkPath(cur, this.#c.home);
      selectable = true;
    } catch (e) {
      selectable = false;
      reason = messageOf(e);
    }
    for (const w of all) {
      if (samePath(w.path, cur)) {
        selectable = false;
        reason = `이미 등록된 폴더입니다: ${w.name}`;
      }
    }
    return { ...found, shortcuts, selectable, ...(reason === undefined ? {} : { reason }) };
  }

  /**
   * 등록(id 없음) 또는 수정. 실행 중인 작업 공간은 경로·권한·MCP 를 바꿀 수 없다. 폴더를 바꾸면 예전 폴더의 되돌리기 지점을 버린다
   * (남겨 두면 되돌리기가 옛 폴더의 파일을 새 폴더에 써 넣는다). 받을 수 없는 입력은 {@link InputError}.
   */
  async save(id: number | null, input: SaveInput): Promise<Workspace> {
    this.#c.requireEnabled();
    const { store, checkpoints, catalog } = this.#c.d;
    const real = checkPath(input.path, this.#c.home);
    const m = (input.mode ?? '').trim() === '' ? BYPASS : input.mode!.trim().toLowerCase();
    if (!MODES.includes(m)) {
      throw new InputError(`권한은 [${MODES.join(', ')}] 중 하나여야 합니다: ${input.mode}`);
    }
    let n = (input.name ?? '').trim();
    if (n === '') {
      n = basename(real);
    }
    if (n.length > 80) {
      throw new InputError('이름이 너무 깁니다(80자 이내).');
    }
    const all = store.workspaces();
    for (const o of all) {
      if ((id === null || o.id !== id) && samePath(o.path, real)) {
        throw new InputError(`이미 등록된 폴더입니다: ${o.name}`);
      }
    }
    let w: Workspace | null = null;
    if (id === null) {
      if (all.length >= MAX_WORKSPACES) {
        throw new InputError(`작업 공간은 ${MAX_WORKSPACES}개까지 등록할 수 있습니다.`);
      }
    } else {
      w = store.findWorkspace(id);
      if (w === null) {
        throw new InputError(`작업 공간을 찾을 수 없습니다: #${id}`);
      }
      const busy = this.#c.fileWork.get(id);
      if (busy !== undefined) {
        throw new InputError(`${busy} 중입니다. 끝난 뒤 바꾸세요.`);
      }
    }
    // 고른 MCP 서버·스킬: 지금 등록돼 있는 이름만 남긴다. 목록이 아직 없으면(그 기능을 옮기기 전) 기존 선택을 **그대로** 둔다 —
    // 고른 목록이 없는 옛 행(mcp_servers NULL + ops_mcp = 「등록된 서버 전부」)도 NULL 그대로 둬야 뜻이 바뀌지 않는다
    let mcp: { mcpServers: string | null; opsMcp: boolean };
    let skillCsv: string | null;
    const keep = catalog === null || catalog === undefined;
    if (keep) {
      mcp = w === null ? { mcpServers: '', opsMcp: false } : { mcpServers: w.mcpServers, opsMcp: w.opsMcp };
      skillCsv = w === null ? '' : w.skills;
    } else {
      const knownMcp = new Set(catalog.mcpServers().map((x) => x.name));
      const csv = names(input.mcp)
        .filter((x) => knownMcp.has(x))
        .join(',');
      mcp = { mcpServers: csv, opsMcp: csv !== '' };
      const knownSkills = new Set(catalog.skills().map((x) => x.name));
      skillCsv = names(input.skills)
        .filter((x) => knownSkills.has(x))
        .join(',');
    }
    if (w !== null && store.findActiveIn(w.id).length > 0) {
      const sameMcp = keep || names(mcp.mcpServers).join(',') === mcpList(w, catalog.mcpNames()).join(',');
      if (!samePath(w.path, real) || m !== w.mode || !sameMcp) {
        throw new InputError('요청을 처리하는 중에는 폴더·권한·MCP를 바꿀 수 없습니다. 끝난 뒤 바꾸세요.');
      }
    }
    const values = { name: n, path: real, mode: m, mcpServers: mcp.mcpServers, opsMcp: mcp.opsMcp, skills: skillCsv };
    if (w === null) {
      const saved = store.insertWorkspace(values);
      log.info(`작업 공간 등록 #${saved.id} ${saved.name} (${saved.path}, ${saved.mode})`);
      return saved;
    }
    const moved = !samePath(w.path, real);
    const saved = store.updateWorkspace(w.id, values)!;
    if (moved) {
      this.#c.fileWork.set(w.id, DROPPING);
      try {
        await checkpoints.drop(w.id);
      } finally {
        this.#c.fileWork.delete(w.id);
      }
      log.info(`작업 공간 #${w.id} 폴더 변경 → 되돌리기 지점 삭제 (${saved.path})`);
    }
    return saved;
  }

  /** 등록 해제: 대화 기록·활동 로그·첨부 이미지·되돌리기 지점만 지우고 폴더는 건드리지 않는다. */
  async delete(id: number): Promise<string> {
    this.#c.requireEnabled();
    const { store, events, checkpoints, attachments } = this.#c.d;
    const w = store.findWorkspace(id);
    if (w === null) {
      throw new InputError(`작업 공간을 찾을 수 없습니다: #${id}`);
    }
    if (store.findActiveIn(id).length > 0) {
      throw new InputError('요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 삭제하세요.');
    }
    const busy = this.#c.fileWork.get(id);
    if (busy !== undefined) {
      throw new InputError(`${busy} 중입니다. 끝난 뒤 삭제하세요.`);
    }
    // 대화 기록을 지운다고 안내하므로 활동 로그(요청·도구 상세·답변이 들어 있다)도 함께 지운다
    for (const turnId of store.deleteWorkspace(id)) {
      events.clear(eventId(turnId));
      attachments.delete(turnId);
    }
    this.#c.fileWork.set(id, DROPPING);
    try {
      await checkpoints.drop(id); // 되돌리기 지점(파일 사본)도 남기지 않는다
    } finally {
      this.#c.fileWork.delete(id);
    }
    log.info(`작업 공간 등록 해제 #${id} ${w.name}`);
    return `「${w.name}」 등록을 해제했습니다. 폴더와 파일은 그대로 있습니다.`;
  }

  /** 폴더 전체의 파일 경로(화면의 「파일 찾기」용). */
  names(workspaceId: number): Promise<{ files: string[]; more: boolean }> {
    return files.names(this.#c.root(workspaceId));
  }

  tree(workspaceId: number, dir: string | null | undefined): files.ListResult {
    return files.list(this.#c.root(workspaceId), dir);
  }

  file(workspaceId: number, path: string | null | undefined, ifMtime: number): files.FileResult {
    return files.read(this.#c.root(workspaceId), path, ifMtime);
  }

  diff(workspaceId: number, path: string | null | undefined): Promise<files.GitDiffResult> {
    return gitDiff(this.#c.root(workspaceId), path);
  }

  /** 그림 파일의 실제 경로(그림 형식이 아니거나 너무 크면 {@link InputError}). */
  image(workspaceId: number, path: string | null | undefined): string {
    return files.imageFile(this.#c.root(workspaceId), path);
  }
}
