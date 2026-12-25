import type { CodingAgent, RunRequest, RunResult } from '../agent/coding-agent.ts';
import type { MessageDelivery, SendMessageResult, SessionChat as SessionChatView } from '../api/agent.ts';
import { ANSWER, INFO, type IssueEventBus, REPLY } from './event-bus.ts';
import { DELIVERED, DROPPED, type MessageRow, QUEUED, SENT, type SessionMessageStore } from './message-store.ts';
import { rebuttalOf } from './pr-reasons.ts';
import { pushedOf } from './pr-shared.ts';
import {
  CI_WAIT,
  isActive,
  isPrStage,
  type IssueSession,
  isWaiting,
  MERGE_WAIT,
  MERGING,
  NEW,
  PR_REVIEWING,
  PUSHING,
  READY,
  sessionRef,
  VERIFYING,
} from './session.ts';
import type { IssueSessionStore } from './session-store.ts';
import { abbreviate, ABORT, DIFF, isApproveOrVerify, MERGE, norm, sectionBody, STATUS } from './texts.ts';
import type { WorkQueue } from './work-queue.ts';

/**
 * 이슈 작업 중 대화(3.10.0): 확인을 기다리는 때가 아니어도 사용자가 묻고 지시할 수 있게 한다.
 *
 * - 본 세션이 돌고 있으면 그 실행에 바로 넣는다(`CodingAgent.tell`). 하던 일의 다음 틈에 읽고 「## 답변」으로 답한 뒤 일을 잇는다.
 * - 돌고 있지 않으면 줄에 둔다. 본 세션의 다음 실행이 프롬프트에 싣고(`takeFor`), 그 전에 확인 대기에 들어가면 피드백으로 처리한다(`pump`).
 * - 승인·병합·중단 같은 결정은 여기로 받지 않는다 — 사용자가 보지 못한 결과를 승인하지 않게.
 */

const MAX_TEXT = 8000;
const MAX_ITEMS = 200;

const HOW_TO_ANSWER =
  "질문이면 '## 답변'으로 시작하는 짧은 글로 답하고, 지시면 '## 답변'에 어떻게 반영할지 한두 문장으로 알린 뒤 반영하세요. " +
  '지금 단계의 제한(코드 수정 여부, git 금지 등)은 그대로 지키세요.';

const CONTROL_WORD = '승인·병합·중단·상태·diff는 여기로 받지 않습니다. 화면의 버튼을 써 주세요(보신 결과에만 적용되게 하려는 것입니다).';

export interface SessionChatDeps {
  readonly enabled: () => boolean;
  readonly messages: SessionMessageStore;
  readonly sessions: IssueSessionStore;
  readonly events: IssueEventBus;
  readonly agent: CodingAgent;
  readonly queue: WorkQueue;
  readonly usage: { isLimited(): boolean; limitUntilText(): string | null };
  readonly abortRequested: ReadonlySet<number>;
  /** 확인 대기 세션의 피드백으로 처리한다(지금 대기 세대로). */
  readonly feedback: (s: IssueSession, text: string) => Promise<void>;
}

export class SessionChat {
  readonly #d: SessionChatDeps;
  /** 피드백으로 넘겼지만 아직 그 실행이 시작하지 않은 말(세션 → 말 번호). 실행이 프롬프트에 두 번 싣지 않게 하고, 시작하지 못했으면 줄에 남긴다. */
  readonly #feeding = new Map<number, ReadonlySet<number>>();
  /** 피드백으로 넘겼다가 실패한 세션. 저절로 다시 넘기지 않는다 — 고장 난 채 끝없이 돌지 않게. 새 말이나 다음 실행이 싣는다. */
  readonly #stalled = new Set<number>();

  constructor(deps: SessionChatDeps) {
    this.#d = deps;
  }

  // ---------------------------------------------------------------- 받기

  send(id: number, raw: string | null): SendMessageResult {
    const { sessions, events, messages, agent } = this.#d;
    const s = sessions.find(id);
    const text = (raw ?? '').trim();
    const refused = this.#refusal(s) ?? textRefusal(text);
    if (s === null || refused !== null) {
      return { ok: false, result: refused ?? '세션을 찾을 수 없습니다.', delivery: null };
    }
    const event = events.emit(id, REPLY, `작업 중 말: ${abbreviate(text.replaceAll('\n', ' '), 200)}`, text);
    const row = messages.insert(id, event.id, text);
    let delivery = this.#deliveryFor(s);
    if (delivery === 'live') {
      messages.mark([row.id], SENT); // 넣기 전에 적는다 — 읽었다는 신호가 먼저 와도 덮지 않게
      if (s.claudeSessionId === null || !agent.tell(s.claudeSessionId, { id: row.id, text: livePrompt(text) })) {
        messages.mark([row.id], QUEUED); // 그 사이 실행이 끝나 간다
        delivery = 'queued';
      }
    } else if (delivery === 'feedback') {
      this.#stalled.delete(id);
      this.pump(s, true);
    }
    return { ok: true, result: `${sessionRef(s)}: ${this.#hint(s, delivery)}`, delivery };
  }

  /** 대화 보기. 없는 세션이면 null. */
  view(id: number): SessionChatView | null {
    const { sessions, events, messages } = this.#d;
    const s = sessions.find(id);
    if (s === null) {
      return null;
    }
    const status = new Map(messages.list(id).map((m) => [m.eventId, m.status]));
    const items = events.lastWithDetail(id, [REPLY, ANSWER], MAX_ITEMS).map((e) => {
      const st = status.get(e.id);
      return {
        id: e.id,
        from: e.kind === ANSWER ? ('agent' as const) : ('user' as const),
        text: e.detail ?? '',
        at: e.createdAt,
        status:
          st === undefined
            ? null
            : st === DELIVERED
              ? ('delivered' as const)
              : st === DROPPED
                ? ('dropped' as const)
                : ('waiting' as const),
      };
    });
    const refused = this.#refusal(s);
    const delivery = refused === null ? this.#deliveryFor(s) : null;
    return { items, delivery, hint: delivery === null ? (refused ?? '') : this.#hint(s, delivery) };
  }

  /** 지금 이 세션이 말을 받지 않는 까닭(받으면 null). */
  #refusal(s: IssueSession | null): string | null {
    if (!this.#d.enabled()) {
      return '이슈 에이전트가 비활성 상태입니다.';
    }
    if (s === null) {
      return '세션을 찾을 수 없습니다.';
    }
    if (!isActive(s)) {
      return '끝난 작업이라 말을 받지 않습니다. 다시 시작한 뒤 보내 주세요.';
    }
    if (this.#d.abortRequested.has(s.id)) {
      return '중단하는 중이라 말을 받지 않습니다.';
    }
    if (s.state === MERGING) {
      return '병합하는 중이라 말을 받지 않습니다.';
    }
    if (s.state === PUSHING && !s.prAutomation) {
      return '변경을 올리고 마무리하는 중이라 말을 받지 않습니다.';
    }
    return null;
  }

  #deliveryFor(s: IssueSession): MessageDelivery {
    if (s.claudeSessionId !== null && this.#d.agent.runInfo(s.claudeSessionId) !== null) {
      return 'live';
    }
    return isWaiting(s) && !this.#d.usage.isLimited() && !this.#d.queue.isBusy(s.id) ? 'feedback' : 'queued';
  }

  #hint(s: IssueSession, delivery: MessageDelivery): string {
    if (delivery === 'live') {
      return '작업 중인 Claude에게 바로 전합니다. 하던 일의 다음 틈에 읽고 답합니다.';
    }
    if (delivery === 'feedback') {
      return '피드백으로 바로 전합니다. 반영한 새 결과로 다시 확인을 받습니다.';
    }
    if (this.#d.usage.isLimited()) {
      return `사용량 한도로 쉬는 중입니다. 풀리면(${this.#d.usage.limitUntilText() ?? '시각 모름'}) 전합니다.`;
    }
    switch (s.state) {
      case NEW:
      case READY:
        return '이 이슈의 차례가 되면 전합니다.';
      case VERIFYING:
        return '검증하는 중입니다. 검증이 끝나면 전합니다.';
      case PUSHING:
      case CI_WAIT:
      case PR_REVIEWING:
        return 'CI 확인과 리뷰를 하는 중입니다. 끝나면 전하고, 그 전에는 자동으로 병합하지 않습니다.';
      default:
        return 'Claude가 다음 일을 시작할 때 전합니다.';
    }
  }

  // ---------------------------------------------------------------- 전하기

  /** 아직 전하지 못한 말이 있는가. */
  waiting(id: number): boolean {
    return this.#d.messages.list(id, QUEUED).length > 0;
  }

  /**
   * 본 세션의 실행 하나를 감싼다: 줄에 있던 말을 프롬프트에 싣고, 도는 동안 말을 받고, 답을 대화에 남긴다.
   * 실행이 던지거나(한도·상한·중단) 오류 결과로 끝나면 읽었는지 알 수 없으니 실은 말을 줄로 되돌린다.
   */
  async run(id: number, request: RunRequest, start: (request: RunRequest) => Promise<RunResult>): Promise<RunResult> {
    const { messages } = this.#d;
    const fed = this.#feeding.get(id) ?? new Set<number>();
    this.#feeding.delete(id);
    const rows = messages.list(id, QUEUED);
    const ids = rows.map((m) => m.id);
    const fresh = rows.filter((m) => !fed.has(m.id)); // 나머지는 피드백으로 프롬프트에 이미 있다
    const added = fresh.length > 0 ? queuedPrompt(fresh) : ids.length > 0 ? `\n\n${HOW_TO_ANSWER}` : '';
    let answered = false;
    let done = false;
    messages.mark(ids, SENT);
    try {
      const result = await start({
        ...request,
        prompt: request.prompt + added,
        listener: (kind, message, detail) => {
          request.listener?.(kind, message, detail);
          if (kind === 'TEXT' && detail !== null) {
            answered = this.#noteAnswer(id, sectionBody(detail, '답변')) || answered;
          }
        },
        onTold: (messageId, read) => messages.mark([messageId], read ? DELIVERED : SENT),
      });
      if (!result.error) {
        done = true;
        messages.mark(ids, DELIVERED);
        if (ids.length > 0 && !answered) {
          this.#noteAnswer(id, rebuttalOf(result.text)); // PR 수정의 출력 틀은 답을 「## 반박」에 적게 한다
        }
      }
      return result;
    } finally {
      if (done) {
        this.#stalled.delete(id);
      } else if (fed.size > 0 && !this.#d.usage.isLimited()) {
        this.#stalled.add(id);
      }
      messages.move(id, [SENT], QUEUED);
    }
  }

  #noteAnswer(id: number, answer: string | null): boolean {
    if (answer === null || answer === '') {
      return false;
    }
    this.#d.events.emit(id, ANSWER, abbreviate(answer.replaceAll('\n', ' '), 200), answer);
    return true;
  }

  /** 상태가 바뀌었다. 확인 대기에 들어갔으면 작업 중에 받아 둔 말을 피드백으로 잇는다. */
  entered(s: IssueSession): void {
    if (!isWaiting(s)) {
      return;
    }
    if (this.#feeding.delete(s.id) && !this.#d.usage.isLimited()) {
      this.#stalled.add(s.id); // 넘긴 피드백이 실행까지 가지 못하고 돌아왔다(작업트리 준비 실패 등)
    }
    this.pump(s);
  }

  /**
   * 확인 대기 세션의 줄에 있는 말을 피드백으로 처리한다. 한도 중이면 두고, 풀린 뒤 {@link pumpAll} 이 잇는다.
   * `asked`: 사용자가 이 대기 상태를 보고 지금 보냈다. 아니면 다른 사람의 커밋이 들어온 병합 대기에서는 넘기지 않는다 —
   * 병합 대기의 피드백은 지금 head 를 받아들인다는 뜻이라, 보지 못한 커밋을 받아들이게 된다.
   */
  pump(s: IssueSession, asked = false): void {
    const id = s.id;
    if (!isWaiting(s) || !this.waiting(id) || this.#d.usage.isLimited() || this.#stalled.has(id)) {
      return;
    }
    const held = (cur: IssueSession): boolean => !asked && hasForeignHead(cur);
    if (held(s)) {
      return;
    }
    this.#d.queue.submitFor(
      id,
      async () => {
        const cur = this.#d.sessions.find(id);
        if (cur === null || !isWaiting(cur) || this.#d.abortRequested.has(id) || this.#d.usage.isLimited() || held(cur)) {
          return;
        }
        const rows = this.#d.messages.list(id, QUEUED);
        if (rows.length === 0) {
          return; // 앞 작업의 실행이 이미 실어 갔다
        }
        this.#feeding.set(id, new Set(rows.map((m) => m.id))); // 전함으로 적는 것은 실행이 끝난 뒤다(`run`)
        await this.#d.feedback(cur, `(작업 중에 보낸 말)\n${rows.map((m) => m.text).join('\n\n')}`);
      },
      { slot: !isPrStage(s) },
    );
  }

  /** 줄에 말이 남은 확인 대기 세션을 모두 잇는다(한도가 풀린 뒤·다시 띄운 뒤). */
  pumpAll(): void {
    for (const id of this.#d.messages.sessionsWaiting()) {
      const s = this.#d.sessions.find(id);
      if (s !== null && !this.#d.queue.isBusy(id)) {
        this.pump(s);
      }
    }
  }

  // ---------------------------------------------------------------- 정리

  /** 기동 때: 넣어 둔 채 끊긴 말을 줄로 되돌린다. */
  recover(): void {
    this.#d.messages.move(null, [SENT], QUEUED);
  }

  /** 분석을 새 에이전트 세션으로 처음부터 다시 한다 — 앞 세션이 읽은 말도 다시 싣는다. */
  replay(id: number): void {
    this.#d.messages.move(id, [SENT, DELIVERED], QUEUED);
  }

  /** 작업이 끝났다: 전하지 못한 말을 접고 알린다. */
  finish(id: number): void {
    this.#feeding.delete(id);
    this.#stalled.delete(id);
    const dropped = this.#d.messages.move(id, [QUEUED, SENT], DROPPED);
    if (dropped.length > 0) {
      this.#d.events.emit(id, INFO, `전하지 못한 말 ${dropped.length}개 — 작업이 먼저 끝났습니다`, dropped.map((m) => m.text).join('\n\n'));
    }
  }
}

/** 병합 대기인데 PR head 가 봇이 올린 커밋이 아니다. */
function hasForeignHead(s: IssueSession): boolean {
  return s.state === MERGE_WAIT && s.headSha !== null && !pushedOf(s).includes(s.headSha);
}

function textRefusal(text: string): string | null {
  if (text === '') {
    return '보낼 내용이 비어 있습니다.';
  }
  if (text.length > MAX_TEXT) {
    return `한 번에 ${MAX_TEXT}자까지 보낼 수 있습니다.`;
  }
  const key = norm(text);
  return isApproveOrVerify(text) || [ABORT, MERGE, STATUS, DIFF].some((words) => words.has(key)) ? CONTROL_WORD : null;
}

function livePrompt(text: string): string {
  return (
    `작업 중에 사용자가 보낸 말입니다:\n${text}\n\n${HOW_TO_ANSWER} ` +
    '그런 다음 하던 일을 이어서 마치고, 마지막 보고는 처음에 정한 출력 형식 그대로 전체를 쓰세요.'
  );
}

function queuedPrompt(rows: readonly MessageRow[]): string {
  return `\n\n작업 중에 사용자가 보낸 말(먼저 답하세요):\n${rows.map((m) => m.text).join('\n\n')}\n\n${HOW_TO_ANSWER}`;
}
