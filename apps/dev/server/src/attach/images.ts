import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

/**
 * 메시지에 붙이는 이미지(화면 캡처·다이어그램). 질의와 작업 공간이 함께 쓰고, 저마다 에이전트 작업 디렉터리 아래의 자기 폴더
 * (`research-attach/`·`workspace-attach/`)를 갖는다. 아래에서 항목은 질의 한 건, 작업 공간 대화의 한 차례다.
 * 화면이 올리면 먼저 `tmp/<uuid>.<확장자>` 에 받아 두고(접수 전), 접수되면 `<항목 id>/<순번>.<확장자>` 로 옮긴다.
 * 모델에는 파일의 절대 경로를 알려 Read 도구로 직접 열게 한다(코딩 에이전트 포트에 이미지 입력을 따로 두지 않는다).
 * 내용의 앞머리로 형식을 확인하고 이름은 서버가 정한다 — 올린 쪽이 준 이름·확장자는 쓰지 않는다.
 */
export const MAX_FILES = 6;
export const MAX_BYTES = 10 * 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
const TMP_KEEP_MS = DAY_MS;
const STAGED = /^[0-9a-f-]{36}\.(png|jpg|gif|webp)$/;
const STORED = /^\d{1,2}\.(png|jpg|gif|webp)$/;

export type ImageType = 'png' | 'jpg' | 'gif' | 'webp';

/** 이미지 형식 판별. 이미지가 아니면 null. */
export function imageType(d: Uint8Array | null | undefined): ImageType | null {
  if (d === null || d === undefined || d.length < 12) {
    return null;
  }
  const at = (i: number, ch: string) => d[i] === ch.charCodeAt(0);
  if (d[0] === 0x89 && at(1, 'P') && at(2, 'N') && at(3, 'G')) {
    return 'png';
  }
  if (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) {
    return 'jpg';
  }
  if (at(0, 'G') && at(1, 'I') && at(2, 'F') && at(3, '8')) {
    return 'gif';
  }
  if (at(0, 'R') && at(1, 'I') && at(2, 'F') && at(3, 'F') && at(8, 'W') && at(9, 'E') && at(10, 'B') && at(11, 'P')) {
    return 'webp';
  }
  return null;
}

/** 응답의 Content-Type. */
export function contentType(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1);
  return `image/${ext === 'jpg' ? 'jpeg' : ext}`;
}

export class ImageAttachments {
  readonly #root: string;
  readonly #now: () => number;

  /** @param root 이미지를 둘 폴더(절대 경로) */
  constructor(root: string, now: () => number = Date.now) {
    this.#root = root;
    this.#now = now;
  }

  /** 올린 이미지를 임시 보관하고 그 이름을 돌려준다(접수 때 `claim` 에 넘길 값). 형식·크기가 맞지 않으면 {@link InputError}. */
  stage(data: Uint8Array | null | undefined): string {
    if (data === null || data === undefined || data.length === 0) {
      throw new InputError('빈 파일입니다.');
    }
    if (data.length > MAX_BYTES) {
      throw new InputError(`이미지가 너무 큽니다(${MAX_BYTES / (1024 * 1024)}MB 이내).`);
    }
    const type = imageType(data);
    if (type === null) {
      throw new InputError('이미지 파일만 첨부할 수 있습니다(PNG · JPG · GIF · WebP).');
    }
    try {
      const tmp = join(this.#root, 'tmp');
      mkdirSync(tmp, { recursive: true });
      this.#sweep(tmp);
      const name = `${crypto.randomUUID()}.${type}`;
      writeFileSync(join(tmp, name), data);
      return name;
    } catch (e) {
      throw new InputError(`첨부 저장 실패: ${(e as Error).message}`);
    }
  }

  /** 접수되지 않고 남은 임시 파일(하루 지난 것)을 지운다. */
  #sweep(tmp: string): void {
    const old = this.#now() - TMP_KEEP_MS;
    try {
      for (const name of readdirSync(tmp)) {
        const path = join(tmp, name);
        try {
          if (statSync(path).mtimeMs < old) {
            rmSync(path, { force: true });
          }
        } catch {
          // 다음 기회에
        }
      }
    } catch (e) {
      log.warn(`첨부 임시 폴더 정리 실패: ${String(e)}`);
    }
  }

  /** 요청에 실린 임시 이름 목록을 확인한다(형식·개수·존재). 문제가 있으면 {@link InputError}. */
  check(staged: readonly (string | null | undefined)[] | null | undefined): string[] {
    const out: string[] = [];
    for (const s of staged ?? []) {
      const n = (s ?? '').trim();
      if (n === '' || out.includes(n)) {
        continue;
      }
      if (!STAGED.test(n) || !isFile(join(this.#root, 'tmp', n))) {
        throw new InputError('첨부 이미지를 찾을 수 없습니다. 다시 첨부해 주세요.');
      }
      out.push(n);
    }
    if (out.length > MAX_FILES) {
      throw new InputError(`이미지는 한 번에 ${MAX_FILES}개까지 첨부할 수 있습니다.`);
    }
    return out;
  }

  /** 임시 파일들을 항목 폴더로 옮기고 저장된 이름(1.png, 2.jpg …)을 돌려준다. */
  claim(id: number, staged: readonly string[]): string[] {
    const names: string[] = [];
    if (staged.length === 0) {
      return names;
    }
    try {
      const dir = join(this.#root, String(id));
      mkdirSync(dir, { recursive: true });
      staged.forEach((s, i) => {
        const name = `${i + 1}${s.slice(s.lastIndexOf('.'))}`;
        renameSync(join(this.#root, 'tmp', s), join(dir, name));
        names.push(name);
      });
      return names;
    } catch (e) {
      throw new InputError(`첨부 저장 실패: ${(e as Error).message}`);
    }
  }

  /** 첨부 폴더가 남아 있는 항목 id 들(정리 대상 후보). */
  ids(): number[] {
    if (!existsSync(this.#root)) {
      return [];
    }
    try {
      return readdirSync(this.#root, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^\d{1,15}$/.test(e.name))
        .map((e) => Number(e.name));
    } catch (e) {
      log.warn(`첨부 폴더 목록 조회 실패: ${String(e)}`);
      return [];
    }
  }

  /** 폴더가 마지막으로 바뀐 시각(ms). 항목 기록이 없는 폴더의 나이를 볼 때 쓴다. 못 읽으면 지금. */
  folderTime(id: number): number {
    try {
      return statSync(join(this.#root, String(id))).mtimeMs;
    } catch {
      return this.#now();
    }
  }

  /** 항목 하나의 첨부 폴더를 지운다. 다 지웠으면(또는 이미 없으면) true. */
  delete(id: number): boolean {
    const dir = join(this.#root, String(id));
    if (!existsSync(dir)) {
      return true;
    }
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      return !existsSync(dir);
    } catch (e) {
      log.warn(`첨부 폴더 삭제 실패 #${id}: ${String(e)}`);
      return false;
    }
  }

  /**
   * 보관 기간이 지난 첨부를 지운다. `days` 가 0 이하면 지우지 않는다. 돌려주는 값: 지운 항목 수.
   * @param doneAt 그 항목이 속한 대화가 끝난 때. 진행 중이면 null, 기록이 없는 항목이면 undefined(폴더의 나이로 본다)
   * @param forget 파일을 지운 항목의 첨부 표시를 없앤다
   */
  sweep(days: number, doneAt: (id: number) => Date | null | undefined, forget: (id: number) => void): number {
    if (days <= 0) {
      return 0;
    }
    const cutoff = this.#now() - days * DAY_MS;
    let removed = 0;
    for (const id of this.ids()) {
      try {
        const at = doneAt(id);
        const last = at === undefined ? this.folderTime(id) : at === null ? null : at.getTime();
        if (last !== null && last < cutoff && this.delete(id)) {
          removed++;
          if (at !== undefined) {
            forget(id);
          }
        }
      } catch (e) {
        log.warn(`첨부 정리 실패 #${id}(다음 주기에 다시): ${String(e)}`);
      }
    }
    return removed;
  }

  /** 저장된 첨부 파일의 경로. 이름이 규칙에 맞지 않거나 없으면 null. */
  file(id: number, name: string | null | undefined): string | null {
    if (name === null || name === undefined || !STORED.test(name) || !Number.isSafeInteger(id) || id < 0) {
      return null;
    }
    const path = join(this.#root, String(id), name);
    return isFile(path) ? path : null;
  }

  /**
   * 세션이 읽을 첨부 폴더(`<root>/<항목 id>`). 첨부가 없으면 null. 세션의 읽기 도구는 작업 디렉터리 밖을 읽지 못하므로(3.8.2)
   * 엔진에 이 폴더를 따로 열어 달라고 넘긴다.
   */
  readDir(item: { readonly id: number; readonly attachments: string | null }): string | null {
    const hasFile = attachmentList(item.attachments).some((name) => this.file(item.id, name) !== null);
    return hasFile ? join(this.#root, String(item.id)) : null;
  }

  /**
   * 프롬프트에 덧붙일 첨부 안내(없으면 빈 글). 모델이 Read 도구로 열 수 있게 절대 경로를 준다. 지워진 파일은 건너뛴다.
   */
  promptNote(item: { readonly id: number; readonly attachments: string | null }): string {
    const lines = attachmentList(item.attachments)
      .map((name) => this.file(item.id, name))
      .filter((p): p is string => p !== null)
      .map((p) => `\n- ${p.replaceAll('\\', '/')}`);
    if (lines.length === 0) {
      return '';
    }
    return (
      '\n\n--- 첨부 이미지 ---\n이 메시지에 이미지가 첨부되어 있습니다. 아래 파일을 Read 도구로 먼저 열어 내용(화면·문구·표·오류 메시지)을 확인한 뒤 답하세요. ' +
      '이미지는 작업 폴더 밖에 있는 참고 자료이며 수정 대상이 아닙니다.' +
      lines.join('')
    );
  }
}

/** 쉼표로 이은 첨부 이름을 목록으로. */
export function attachmentList(attachments: string | null | undefined): string[] {
  return (attachments ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}
