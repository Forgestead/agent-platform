import { log } from '@forgestead/agent-core/log.ts';

import type { WorkspaceContext } from './service-context.ts';
import type { WorkspaceTurn } from './workspace.ts';

/** 요청에 붙이는 이미지: 올려 두기, 보기, 세션에 열어 줄 자리, 보관 기간이 지난 것 정리. */
export class WorkspaceImages {
  readonly #c: WorkspaceContext;

  constructor(c: WorkspaceContext) {
    this.#c = c;
  }

  /** 화면이 올린 이미지를 임시 보관하고 이름을 돌려준다(접수 때 그 이름을 함께 보낸다). */
  stage(data: Uint8Array | null | undefined): string {
    this.#c.requireEnabled();
    return this.#c.d.attachments.stage(data);
  }

  file(turnId: number, name: string): string | null {
    return this.#c.d.attachments.file(turnId, name);
  }

  /**
   * 세션이 읽을 첨부 폴더: 이 대화의 이 차례까지 전부. 같은 세션을 이어 쓰므로 「아까 그 화면 다시 봐」가 앞 요청의 첨부를 읽을 수 있어야
   * 한다. 지운 첨부는 빠진다.
   */
  readDirs(t: WorkspaceTurn): string[] {
    return this.#c.d.store
      .findThread(t.threadId)
      .filter((x) => x.id <= t.id)
      .map((x) => this.#c.d.attachments.readDir(x))
      .filter((d): d is string => d !== null);
  }

  /** 대화가 끝나고 `WORKSPACE_ATTACHMENT_KEEP_DAYS` 일이 지난 이미지 파일을 지운다. 대화를 이으면 그만큼 밀린다. 지운 요청 수. */
  sweep(): number {
    const { config, attachments, store } = this.#c.d;
    if (!this.#c.enabled) {
      return 0;
    }
    const removed = attachments.sweep(
      config.attachmentKeepDays,
      (id) => {
        const t = store.find(id);
        return t === null ? undefined : store.threadDoneAt(t.threadId);
      },
      (id) => store.setAttachments(id, null),
    );
    if (removed > 0) {
      log.info(`작업 공간 첨부 이미지 정리: ${removed}건(대화 종료 후 ${config.attachmentKeepDays}일 경과)`);
    }
    return removed;
  }
}
