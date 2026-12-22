import { log } from '@forgestead/agent-core/log.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { ERROR, INFO, STATE } from '../issue/event-bus.ts';
import { ABORTED, EFFORTS, eventId, FAILED, isActive, MODELS, NEW, type ResearchJob, RUNNING } from './job.ts';
import type { ResearchContext } from './service-context.ts';
import { abbreviate } from './texts.ts';

export const MAX_QUESTION = 4000;

/** 질문 접수 값. */
export interface SubmitInput {
  readonly question: string | null | undefined;
  /** 새 질의의 대상(`group/repo`·마지막 마디·`@브랜치`). 후속 질문이면 쓰지 않는다. */
  readonly projects?: readonly string[] | null;
  readonly model?: string | null;
  readonly effort?: string | null;
  /** 있으면 그 스레드의 후속 질문(프로젝트·모델·노력은 첫 질문의 값). */
  readonly parentId?: number | null;
  /** 접수 경로(dashboard / routine). 옛 기록에는 messenger 도 있다. */
  readonly requester?: string | null;
  /** 2차 검증. 없으면 새 질의는 설정 기본값, 후속 질문은 첫 질문의 값. */
  readonly verify?: boolean | null;
  /** 결과 형식(`issue` 면 이슈 초안). 항목마다 따로이며 후속 질문이 물려받지 않는다. */
  readonly kind?: string | null;
  /** 화면이 먼저 올려 둔 첨부 이미지의 임시 이름. 항목마다 따로다. */
  readonly attachments?: readonly string[] | null;
}

/** 질의 접수와 차례: 기동 때 정리, 접수, 하나씩 돌리기, 중단. */
export class ResearchQueue {
  readonly #c: ResearchContext;

  constructor(c: ResearchContext) {
    this.#c = c;
  }

  /** 기동 정리: 실행 중이던 질의는 중간 상태를 알 수 없으므로 실패로 닫는다(후속 질문으로 같은 세션을 이어 갈 수는 있다). */
  start(): void {
    // 꺼진 채 띄워도 닫는다 — 남겨 두면 화면에 영영 「실행 중」으로 보이고 중단도 먹지 않는다
    const { jobs, events } = this.#c.d;
    for (const j of jobs.findByState(RUNNING)) {
      j.state = FAILED;
      j.lastError = '봇 재기동으로 중단됨';
      j.finishedAt = new Date(this.#c.now());
      jobs.update(j);
      events.emit(eventId(j.id), ERROR, '봇 재기동으로 중단됨');
    }
    if (!this.#c.enabled) {
      log.info('질의 워크플로우 비활성(RESEARCH_ENABLED=false 또는 ISSUE_ENABLED=false)');
      return;
    }
    this.kick();
  }

  /**
   * 질문 접수. `parentId` 가 있으면 그 스레드의 후속 질문이다(첫 질문의 세션을 잇고, 프로젝트·모델·노력을 물려받는다).
   * 받을 수 없는 입력은 {@link InputError}(메시지를 그대로 사용자에게 보여 준다).
   */
  async submit(input: SubmitInput): Promise<ResearchJob> {
    const { jobs, events, attachments, config } = this.#c.d;
    if (!this.#c.enabled) {
      throw new InputError('질의 워크플로우가 비활성 상태입니다(research.enabled / issue.enabled).');
    }
    const q = (input.question ?? '').trim();
    if (q === '') {
      throw new InputError('질문을 입력하세요.');
    }
    if (q.length > MAX_QUESTION) {
      throw new InputError(`질문이 너무 깁니다(${MAX_QUESTION}자 이내).`);
    }
    const images = attachments.check(input.attachments);
    const parentId = input.parentId ?? null;
    const base = {
      question: q,
      requester: input.requester ?? null,
      kind: input.kind === null || input.kind === undefined || input.kind.trim() === '' ? 'doc' : input.kind.trim(),
    };
    let job: ResearchJob;
    if (parentId !== null) {
      // 이 가지에는 `await` 가 없다: 확인(앞 질문이 끝났는가)과 넣기 사이에 다른 접수가 끼어들지 못한다
      const parent = jobs.find(parentId);
      if (parent === null) {
        throw new InputError(`이어갈 질의를 찾을 수 없습니다: #${parentId}`);
      }
      const root = parent.rootId === parent.id ? parent : jobs.find(parent.rootId);
      const thread = root === null ? [] : jobs.findThread(root.id);
      const last = thread.at(-1);
      if (root === null || last === undefined) {
        throw new InputError(`이어갈 질의를 찾을 수 없습니다: #${parentId}`);
      }
      if (isActive(last)) {
        throw new InputError('이 스레드의 이전 질문이 아직 진행 중입니다. 끝난 뒤 이어서 질문하세요.');
      }
      if (root.claudeSessionId === null || root.claudeSessionId.trim() === '') {
        throw new InputError('이 스레드는 이어갈 세션이 없습니다(첫 질문이 실행되지 않았음). 새 질의로 올려 주세요.');
      }
      job = jobs.insert({
        ...base,
        parentId: last.id,
        rootId: root.id,
        projects: root.projects,
        model: root.model,
        effort: root.effort,
        claudeSessionId: root.claudeSessionId,
        verify: input.verify ?? root.verify,
      });
    } else {
      const model = this.normalizeModel(input.model);
      const effort = this.normalizeEffort(input.effort);
      const ps = await this.#c.view.normalizeProjects(input.projects ?? [], true);
      if (ps.length === 0) {
        throw new InputError('대상 프로젝트를 하나 이상 고르세요.');
      }
      // 브랜치를 확인하는 동안(`await`) 첨부 파일이 없어졌을 수 있다 → 넣기 직전에 다시 본다
      attachments.check(images);
      job = jobs.insert({
        ...base,
        parentId: null,
        rootId: 0,
        projects: ps.join(','),
        model,
        effort,
        claudeSessionId: null,
        verify: input.verify ?? config.verify,
      });
    }
    if (images.length > 0) {
      try {
        job.attachments = attachments.claim(job.id, images).join(',');
      } catch (e) {
        // 거부로 답하는 질문이 대기열에 남아 이미지 없이 돌지 않게 지운다(여기까지 `await` 가 없어 아직 아무도 집지 않았다)
        attachments.delete(job.id);
        jobs.delete(job.id);
        throw e;
      }
      jobs.setAttachments(job.id, job.attachments);
    }
    const eid = eventId(job.id);
    events.emit(eid, STATE, `${parentId === null ? '리서치 접수' : '후속 질문 접수'} → NEW`, NEW);
    if (images.length > 0) {
      events.emit(eid, INFO, `첨부 이미지 ${images.length}개`);
    }
    events.emit(eid, INFO, `질문: ${abbreviate(q, 300)}`, q);
    log.info(`질의 접수 #${job.id} root=${job.rootId} projects=${job.projects} model=${job.model}/${job.effort} by=${base.requester}`);
    this.kick();
    return job;
  }

  normalizeModel(model: string | null | undefined): string {
    const m = (model ?? '').trim().toLowerCase();
    if (m === '') {
      return this.#c.d.config.model ?? this.#c.d.models().designModel;
    }
    if (!MODELS.includes(m)) {
      throw new InputError(`모델은 [${MODELS.join(', ')}] 중 하나여야 합니다: ${model}`);
    }
    return m;
  }

  normalizeEffort(effort: string | null | undefined): string {
    const e = (effort ?? '').trim().toLowerCase();
    if (e === '') {
      return this.#c.d.config.effort ?? this.#c.d.models().designEffort;
    }
    if (!EFFORTS.includes(e)) {
      throw new InputError(`노력 단계는 [${EFFORTS.join(', ')}] 중 하나여야 합니다: ${effort}`);
    }
    return e;
  }

  /** 대기열을 본다. 이미 도는 중이면 그 실행이 끝난 뒤 이어서 본다. */
  kick(): void {
    this.#c.pump = this.#c.pump.then(() => this.#drain()).catch((e: unknown) => log.error(`질의 실행 줄 오류: ${String(e)}`));
  }

  /** 주기 작업: 한도로 기다리는 대기열을 다시 본다(풀리면 자동으로 시작). */
  tick(): void {
    if (this.#c.enabled) {
      this.kick();
    }
  }

  async #drain(): Promise<void> {
    const { jobs, usage, events } = this.#c.d;
    for (;;) {
      const next = jobs.findNextNew();
      if (next === null) {
        return;
      }
      if (usage.isLimited()) {
        if (!this.#c.limitLogged) {
          this.#c.limitLogged = true;
          events.emit(eventId(next.id), INFO, `Claude 사용량 한도 — 리셋(${usage.limitUntilText()}) 뒤 자동 시작`);
        }
        return;
      }
      this.#c.limitLogged = false;
      this.#c.runningId = next.id;
      let again = true;
      try {
        again = await this.#c.run.run(next);
      } catch (e) {
        log.error(`질의 #${next.id} 처리 중 오류: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        again = false; // 같은 질의를 곧바로 다시 집지 않는다(주기 작업이 다시 본다)
      } finally {
        this.#c.runningId = null;
        this.#c.abortRequested.delete(next.id);
      }
      if (!again) {
        return;
      }
    }
  }

  abort(id: number): string {
    const { jobs, agent, events } = this.#c.d;
    const j = jobs.find(id);
    if (j === null) {
      return `질의를 찾을 수 없습니다: #${id}`;
    }
    if (!isActive(j)) {
      return `#${id} 는 이미 종료된 질의입니다 (${j.state}).`;
    }
    if (j.state === NEW && this.#c.runningId !== id) {
      this.#c.finish(j, ABORTED, null, '사용자 중단(대기열)');
      return `#${id} 중단 요청을 접수했습니다.`;
    }
    if (this.#c.runningId !== id) {
      // RUNNING 인데 이 프로세스가 돌리고 있지 않다(기동 정리 전에 남은 것): 기다릴 실행이 없으니 바로 닫는다
      this.#c.finish(j, ABORTED, null, '사용자 중단');
      return `#${id} 중단 요청을 접수했습니다.`;
    }
    this.#c.abortRequested.add(id);
    let killed = j.claudeSessionId !== null && agent.kill(j.claudeSessionId);
    const side = this.#c.sideSessions.get(id);
    if (side !== undefined) {
      killed = agent.kill(side) || killed;
    }
    if (killed) {
      events.emit(eventId(id), INFO, '중단 요청 — 실행 중인 Claude 프로세스 종료');
    }
    return `#${id} 중단 요청을 접수했습니다.${killed ? ' (실행 중이던 질의를 종료합니다)' : ''}`;
  }
}
