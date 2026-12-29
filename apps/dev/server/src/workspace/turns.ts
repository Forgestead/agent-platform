import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { ERROR, INFO, STATE } from '../issue/event-bus.ts';
import type { WorkspaceContext } from './service-context.ts';
import { isDirectory, messageOf } from './service-shared.ts';
import { abbreviate, ABORTED, eventId, FAILED, isActive, NEW, RUNNING, type Workspace, type WorkspaceTurn } from './workspace.ts';

/** 요청 길이 상한. 리서치 결과를 붙여 넘기는 경우가 있어 넉넉히 둔다. */
export const MAX_QUESTION = 24_000;

/** 작업 공간의 파일 작업(그동안 같은 작업 공간의 다른 일을 받지 않는다) — 안내 글에 「… 중입니다」로 들어간다. */
export const REVERTING = '파일을 되돌리는';

export const DROPPING = '되돌리기 지점을 지우는';

/** 턴 받기와 끝내기: 기동 때 정리, 접수, 줄 세우기, 중단. */
export class WorkspaceTurns {
  readonly #c: WorkspaceContext;

  constructor(c: WorkspaceContext) {
    this.#c = c;
  }

  /**
   * 기동 정리: 이 프로세스가 돌리지 않는 진행 중 차례(앞 실행이 남긴 것)를 실패로 닫는다. 꺼져 있어도 한다 — 남으면 그 작업 공간에
   * 새 요청을 못 보내고, 켠 뒤에도 영영 「작업 중」으로 보인다.
   */
  start(): void {
    const { store, events } = this.#c.d;
    for (const t of store.findActive()) {
      const started = t.state === RUNNING;
      t.state = FAILED;
      t.lastError = started
        ? '플랫폼 재시작으로 중단되었습니다. 그때까지 변경한 내용은 폴더에 남아 있으니 「이어서 진행해 줘」라고 보내면 같은 세션으로 계속합니다.'
        : '플랫폼 재시작으로 시작하지 못했습니다. 다시 보내 주세요.';
      t.finishedAt = new Date(this.#c.now());
      store.update(t);
      events.emit(eventId(t.id), ERROR, '플랫폼 재시작으로 중단됨');
    }
    if (!this.#c.enabled) {
      log.info('작업 공간 비활성(WORKSPACE_ENABLED=false)');
      return;
    }
    log.info(`작업 공간 활성: 등록 ${store.workspaces().length}개, 동시 ${this.#c.d.config.concurrency}건`);
  }

  /**
   * 요청 접수. `threadId` 가 있으면 그 대화에 이어 붙인다(같은 세션). 폴더를 직접 고치므로 작업 공간마다 한 번에 한 요청.
   * 받을 수 없는 입력은 {@link InputError}.
   * `await` 가 없다: 확인(앞선 요청이 끝났는가)과 넣기 사이에 다른 접수가 끼어들지 못한다.
   */
  submit(
    workspaceId: number,
    question: string | null | undefined,
    threadId: number | null,
    model: string | null,
    staged: readonly string[] = [],
    issueSessionId: number | null = null,
  ): WorkspaceTurn {
    this.#c.requireEnabled();
    const { store, events, usage, attachments } = this.#c.d;
    const w = store.findWorkspace(workspaceId);
    if (w === null) {
      throw new InputError(`폴더를 찾을 수 없습니다: #${workspaceId}`);
    }
    if (!isDirectory(w.path)) {
      throw new InputError(`폴더가 없습니다: ${w.path} — 옮겼다면 폴더 설정에서 경로를 수정하세요.`);
    }
    const q = (question ?? '').trim();
    if (q === '') {
      throw new InputError('요청을 입력하세요.');
    }
    if (q.length > MAX_QUESTION) {
      throw new InputError(`요청이 너무 깁니다(${MAX_QUESTION}자 이내).`);
    }
    if (store.findActiveIn(workspaceId).length > 0) {
      throw new InputError('이 폴더에서 이전 요청을 처리하는 중입니다. 끝난 뒤(또는 중단한 뒤) 보내 주세요.');
    }
    const fileWork = this.#c.fileWork.get(workspaceId);
    if (fileWork !== undefined) {
      throw new InputError(`이 폴더의 ${fileWork} 중입니다. 끝난 뒤 보내 주세요.`);
    }
    if (usage.isLimited()) {
      throw new InputError(`Claude 사용량 한도에 걸려 있습니다. 초기화(${usage.limitUntilText() ?? '시각 모름'}) 뒤에 보내 주세요.`);
    }
    let thread = 0;
    if (threadId !== null) {
      const first = store.find(threadId);
      if (first === null || first.workspaceId !== workspaceId) {
        throw new InputError(`이어갈 대화를 찾을 수 없습니다: #${threadId}`);
      }
      thread = first.threadId;
    }
    const images = attachments.check(staged);
    const t = store.insert({
      workspaceId,
      threadId: thread,
      question: q,
      model: this.#c.normalizeModel(model),
      origin: null,
      issueSessionId,
    });
    if (images.length > 0) {
      try {
        t.attachments = attachments.claim(t.id, images).join(',');
      } catch (e) {
        // 거부로 답하는 요청이 이미지 없이 돌지 않게 지운다(아직 줄에 넣지 않았다)
        attachments.delete(t.id);
        store.deleteTurn(t.id);
        throw e;
      }
      store.setAttachments(t.id, t.attachments);
    }
    events.emit(eventId(t.id), STATE, '요청 접수 → NEW', NEW);
    if (images.length > 0) {
      events.emit(eventId(t.id), INFO, `첨부 이미지 ${images.length}개`);
    }
    log.info(`작업 공간 요청 #${t.id} ws=${workspaceId} thread=${t.threadId} model=${t.model ?? '(기본)'}`);
    this.#c.busy.add(t.id);
    this.#c.queue.submitFor(workspaceId, () => this.#runTurn(t.id));
    return t;
  }

  async #runTurn(id: number): Promise<void> {
    const { store } = this.#c.d;
    let t: WorkspaceTurn | null = null;
    let w: Workspace | null = null;
    try {
      t = store.find(id);
      if (t === null || t.state !== NEW) {
        return;
      }
      w = store.findWorkspace(t.workspaceId);
      if (w === null) {
        await this.#c.run.finish(t, null, FAILED, null, '폴더가 등록 해제되었습니다.');
        return;
      }
      await this.#c.run.run(t, w);
    } catch (e) {
      log.warn(`작업 공간 요청 #${id} 처리 오류: ${String(e)}`);
      if (t !== null) {
        try {
          await this.#c.run.finish(t, w, FAILED, null, abbreviate(messageOf(e), 500));
        } catch (again) {
          log.warn(`작업 공간 요청 #${id} 실패 기록 오류: ${String(again)}`);
        }
      }
    } finally {
      // 어떤 경로로 끝났든 진행 중 상태로 남기지 않는다(남으면 그 작업 공간에 새 요청을 못 보낸다)
      try {
        const now = store.find(id);
        if (now !== null && isActive(now)) {
          now.state = FAILED;
          now.lastError = '처리 중 오류로 끝났습니다. 다시 보내 주세요.';
          now.finishedAt = new Date(this.#c.now());
          store.update(now);
        }
      } catch (e) {
        log.warn(`작업 공간 요청 #${id} 마무리 오류: ${String(e)}`);
      }
      this.#c.busy.delete(id);
      this.#c.abortRequested.delete(id);
      this.#c.d.approvals.close(id); // 남은 확인 대기는 거부로 닫는다
      this.#c.askNotified.delete(id);
      this.#c.snapshots.delete(id);
      this.#c.checkpointed.delete(id);
    }
  }

  /** 중단. 대기 중이면 시작하지 않고, 실행 중이면 세션을 끊는다(그때까지 고친 내용은 폴더에 남는다). */
  abort(id: number): string {
    const { store, events, agent, approvals } = this.#c.d;
    const t = store.find(id);
    if (t === null) {
      return `요청을 찾을 수 없습니다: #${id}`;
    }
    if (!isActive(t)) {
      return `이미 끝난 요청입니다 (${t.state}).`;
    }
    if (!this.#c.busy.has(id)) {
      // 이 프로세스가 돌리지 않는 차례(앞 실행이 남긴 것): 끝낼 실행이 없으니 바로 닫는다
      t.state = ABORTED;
      t.lastError = '사용자 중단';
      t.finishedAt = new Date(this.#c.now());
      store.update(t);
      events.emit(eventId(id), STATE, '→ ABORTED', ABORTED);
      return '중단했습니다.';
    }
    if (t.state === NEW) {
      // 빈자리를 기다리며 줄 서 있는 차례: 바로 닫는다(남겨 두면 차례가 올 때까지 그 작업 공간에 새 요청을 못 보낸다).
      // 시작 전이라 `finish` 는 await 없이 DB 까지 쓴다 — 줄의 `#runTurn` 은 NEW 가 아닌 것을 보고 그냥 끝낸다
      this.#c.run
        .finish(t, store.findWorkspace(t.workspaceId), ABORTED, null, '사용자 중단(시작 전)')
        .catch((e: unknown) => log.warn(`작업 공간 요청 #${id} 중단 기록 오류: ${String(e)}`));
      return '중단했습니다.';
    }
    this.#c.abortRequested.add(id);
    approvals.close(id); // 확인을 기다리던 실행은 거부로 풀어 준다
    if (t.claudeSessionId !== null && agent.kill(t.claudeSessionId)) {
      events.emit(eventId(id), INFO, '중단 요청 — 실행 중인 Claude 프로세스 종료');
    }
    return '중단을 요청했습니다. 그때까지 변경한 내용은 폴더에 남습니다.';
  }
}
