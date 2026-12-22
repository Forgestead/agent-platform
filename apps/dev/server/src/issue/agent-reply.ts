import { log } from '@forgestead/agent-core/log.ts';

import type { AgentContext } from './agent-context.ts';
import type { ReplyOutcome } from './agent-deps.ts';
import { INFO, REPLY } from './event-bus.ts';
import { PFX } from './pr-shared.ts';
import { DESIGN_WAIT, isActive, isPrStage, type IssueSession, isWaiting, MERGE_WAIT, REVIEW_WAIT, sessionRef } from './session.ts';
import {
  abbreviate,
  ABORT,
  APPROVE,
  DIFF,
  hasFeedbackPrefix,
  isApproveOrVerify,
  isVerifyOnly,
  looksLikeSentence,
  MERGE,
  MERGE_WAIT_INPUT_ONLY,
  norm,
  normalizeMergeReply,
  parseSelfReply,
  shortSha,
  splitSessionRef,
  STATUS,
} from './texts.ts';

const SELF_REPLY_GUIDE =
  '자기방 답변은 「진행」「중단」「diff」「상태」「검증」(리뷰 대기에서 수정 없이 검증만 다시) 또는 「피드백: …」 만 인정합니다. 그 외 메시지는 무시합니다(상세 피드백은 대시보드에서).';

/** 확인 답변 받기(메신저 글, 메신저 버튼, 화면)와 처리. */
export class AgentReply {
  readonly #c: AgentContext;

  /** 무시 안내를 보낸 "세션 id:상태" — 대기 단계당 한 번만 안내한다. */
  readonly #guidedStates = new Set<string>();

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /**
   * 메신저 명령 라우터가 넘긴 글을 확인 답변으로 전달한다(화면 입력과 같은 `handleReply` 로 간다).
   * 글 앞에 세션 참조(#1, shop#1, owner/repo#1 — 「병합 shop#1」 꼴도)가 있으면 그 세션으로(대기가 하나여도 참조를 뗀다).
   * 참조가 없으면 대기가 하나일 때만 그 세션으로 보낸다. 여럿이면 어느 것이든(「진행」·「중단」·피드백 모두) 받지 않고 대상을 요청한다 —
   * 병합 대기 알림에 답한 「중단」·「피드백: …」 이 함께 기다리던 PR 전 세션을 닫거나 다시 고치게 하지 않게(정한 것 (l)).
   * 답변으로 인정하는 것은 명령(진행·승인·중단·diff·상태·검증·병합)과 「피드백: …」 뿐이다 — 스티커·잡담이 설계 피드백으로
   * 쓰여 재설계가 돌았던 일이 있었다. 무시·참조 누락 안내는 대기 단계당 한 번 여기서 보낸다.
   */
  deliverReply(text: string | null): ReplyOutcome {
    if (!this.#c.config.enabled) {
      return 'NO_WAITING';
    }
    // 앞선 답변을 처리하는 중인 세션도 대상이다: 세션별 줄이 순서를 지키고, 그 사이 단계가 바뀌면 handleReply 가 버린다
    const waiting = this.#c.d.sessions.findWaiting();
    if (waiting.length === 0) {
      return 'NO_WAITING';
    }
    // 「병합 shop#1」 → 「shop#1 병합」(참조가 앞이어야 읽는다) — 병합 대기 알림이 「병합 acme/shop#1」 꼴을 안내한다
    const body = normalizeMergeReply((text ?? '').trim());
    let target: IssueSession | null;
    let rest = body;
    const split = splitSessionRef(body, waiting);
    if (split !== null) {
      target = waiting.find((w) => w.id === split.sessionId) ?? null;
      rest = split.rest;
    } else if (waiting.length === 1) {
      target = waiting[0]!;
    } else {
      return this.#rejectWithoutTarget(waiting, body);
    }
    const accepted = parseSelfReply(rest);
    if (accepted === null || target === null) {
      this.#guideIgnored(waiting[0]!, body);
      return 'IGNORED';
    }
    // 「피드백:」 을 붙여 쓴 글은 접두어를 뗀 뒤에도 피드백으로 다룬다(뗀 글이 「검증만 다시」처럼 읽혀도 명령이 아니다)
    const feedback = hasFeedbackPrefix(rest);
    if (target.state === MERGE_WAIT && !feedback && isApproveOrVerify(accepted)) {
      this.#c.pr.wait.refuseInMergeWait(target, accepted); // 병합 대기의 「진행」·「검증」: 전달하지 않고 안내만
      return 'IGNORED';
    }
    this.#dispatchReply(target, accepted, this.#c.waitGeneration(target.id), feedback);
    return 'DELIVERED';
  }

  /** 대기 세션이 여럿인데 참조가 없는 글: 답변 형식이면 참조를 요청하고, 아니면 무시한다. */
  #rejectWithoutTarget(waiting: readonly IssueSession[], body: string): ReplyOutcome {
    const first = waiting[0]!;
    if (body === '' || parseSelfReply(body) === null) {
      this.#guideIgnored(first, body);
      return 'IGNORED';
    }
    const refs = waiting.map((w) => `#${w.issueNumber}(${w.projectPath.slice(w.projectPath.lastIndexOf('/') + 1)})`).join(', ');
    this.#c.d.events.emit(first.id, INFO, `대상 세션이 없는 답변 무시: ${abbreviate(body, 160)}`);
    const key = `multi:${waiting.map((w) => w.id).join(',')}`;
    if (!this.#guidedStates.has(key)) {
      this.#guidedStates.add(key);
      this.#c.d.notifier.sendSelf(
        `${PFX}확인 대기 중인 이슈가 ${waiting.length}건이라 답변 앞에 대상을 붙여 주세요. 예) 「shop#1 진행」「#7 피드백: …」 (대기: ${refs})` +
          `\n방금 메시지는 적용하지 않았습니다: 「${abbreviate(body, 40)}」`,
      );
    }
    return 'NEEDS_REF';
  }

  /** 답변이 아닌 글을 무시했다는 기록. 문장처럼 보일 때만 대기 단계당 한 번 안내한다(스티커 같은 짧은 것은 조용히 무시). */
  #guideIgnored(first: IssueSession, body: string): void {
    if (body === '') {
      return;
    }
    // 앱 로그에는 글을 남기지 않는다(활동 로그에만)
    this.#c.d.events.emit(first.id, INFO, `자기 대화 메시지 무시(명령/피드백: 접두어 아님): ${abbreviate(body, 200)}`);
    const key = `${first.id}:${first.state}`;
    if (looksLikeSentence(body) && !this.#guidedStates.has(key)) {
      this.#guidedStates.add(key);
      this.#c.d.notifier.sendSelf(`${PFX}${SELF_REPLY_GUIDE} 방금 메시지는 적용하지 않았습니다: 「${abbreviate(body, 40)}」`);
    }
  }

  #dispatchReply(s: IssueSession, reply: string, generation: number, feedback = false): void {
    const id = s.id;
    const expected = s.state; // 같은 대기 단계·같은 세대의 답변만 적용한다
    log.info(`이슈 ${sessionRef(s)} 답변 수신`);
    this.#c.d.events.emit(id, REPLY, `자기 대화 답변: ${abbreviate(reply, 200)}`, reply);
    this.#c.queue.submitFor(id, () => this.handleReply(id, reply, expected, generation, null, feedback), this.#replySlot(s));
  }

  /**
   * 답 처리의 작업 줄 자리: PR 단계(병합 대기)의 답은 자리를 기다리지 않는다 — 병합·상태·중단이 다른 이슈의 분석 뒤에 줄 서지 않게.
   * 피드백이면 그 안에서 PR_FIXING 으로 바꾸고, Claude 를 띄우는 `prFix` 는 자리를 기다린다(정한 것 (g)).
   */
  #replySlot(s: IssueSession): { readonly slot: boolean } {
    return { slot: !isPrStage(s) };
  }

  /**
   * 메신저 버튼용: 세션이 버튼을 만든 때의 대기 상태·세대 그대로면 null, 아니면 지금 상태(지난 버튼 안내용).
   */
  staleWaitState(sessionId: number, expectedState: string, expectedGeneration: number): string | null {
    const s = this.#c.d.sessions.find(sessionId);
    if (s === null) {
      return '없음';
    }
    if (!isWaiting(s) || s.state !== expectedState) {
      return s.state;
    }
    return this.#c.waitGeneration(sessionId) === expectedGeneration ? null : `${s.state}(새 결과)`;
  }

  /**
   * 메신저 버튼·답장 입력이 만든 답변을 그 세션·그 대기 세대에 전달한다(대상 지정이 필요 없다).
   * 대기 상태·세대가 다르면 적용하지 않고 지금 상태를 돌려준다. 전달했으면 null.
   * `mergeSha`: 병합 확인 버튼이 실어 온 head(N1) — 서비스가 지금 head 와 비교해 같을 때만 병합한다. null 이면 글로 온 「병합」처럼 확인 카드부터.
   */
  replyFromChoice(
    sessionId: number,
    expectedState: string,
    expectedGeneration: number,
    reply: string,
    mergeSha: string | null = null,
  ): string | null {
    const stale = this.staleWaitState(sessionId, expectedState, expectedGeneration);
    if (stale !== null) {
      return stale;
    }
    const s = this.#c.d.sessions.find(sessionId);
    this.#c.d.events.emit(
      sessionId,
      REPLY,
      `메신저 버튼 답변: ${abbreviate(reply, 200)}${mergeSha === null ? '' : ` (head ${shortSha(mergeSha) || '없음'})`}`,
      reply,
    );
    this.#c.queue.submitFor(
      sessionId,
      () => this.handleReply(sessionId, reply, expectedState, expectedGeneration, null, false, mergeSha),
      s === null ? {} : this.#replySlot(s),
    );
    return null;
  }

  /**
   * 화면에서 넣는 답변 — 자기 대화의 글과 같게 처리한다(진행·중단·diff·피드백).
   * `sessionId` 가 있으면 화면이 보고 있던 세션이 지금 대기 중일 때만 받는다(세션이 바뀐 뒤 잘못 적용되지 않게).
   * `note`: 「진행」과 함께 보낸 코멘트(입력칸에 글을 쓴 채 진행을 누른 경우). 설계 확인에서는 설계대로 수정하되
   * 코멘트를 추가 지시로 넘기고, 리뷰 확인에서는 푸시하지 않고 코멘트를 반영해 추가 수정한다(확인 안 된 변경이 올라가지 않게).
   * 돌려주는 값: 접수 결과 문구.
   */
  injectReply(text: string | null, sessionId: number | null = null, note: string | null = null): string {
    if (!this.#c.config.enabled) {
      return '이슈 에이전트가 비활성 상태입니다.';
    }
    const { sessions, events, notifier } = this.#c.d;
    const waiting = sessions.findWaiting();
    let s: IssueSession | null;
    if (sessionId !== null) {
      s = sessions.find(sessionId);
      if (s === null || !isActive(s)) {
        return `세션 ${sessionId} 은(는) 진행 중이 아닙니다. 화면을 새로고침해 주세요.`;
      }
      if (!isWaiting(s)) {
        return `${sessionRef(s)} 는 지금 ${s.state} 단계라 답변을 받지 않습니다.`;
      }
    } else if (waiting.length === 1) {
      s = waiting[0]!;
    } else if (waiting.length === 0) {
      return '확인을 기다리는 세션이 없습니다.';
    } else {
      return `확인 대기 중인 세션이 ${waiting.length}건입니다. 대상 세션을 지정해 주세요: ${waiting.map(sessionRef).join(', ')}`;
    }
    if (this.#c.queue.isBusy(s.id)) {
      return `${sessionRef(s)} 의 이전 답변을 처리하는 중입니다. 잠시 후 다시 시도하세요.`;
    }
    const id = s.id;
    const reply = (text ?? '').trim();
    if (reply === '') {
      return '답변 내용이 비어 있습니다.';
    }
    if (s.state === MERGE_WAIT && MERGE.has(norm(reply))) {
      // 화면의 병합은 보여 준 head SHA 를 함께 보내는 「병합」 버튼(/api/issues-merge)으로만(정한 것 (ak))
      return '병합은 화면의 「병합」 버튼으로 해 주세요(보신 head 를 확인하고 병합합니다).';
    }
    if (s.state === MERGE_WAIT && isApproveOrVerify(reply)) {
      // 병합 대기의 「진행」·「검증」은 아무 일도 하지 않는다 — 「전달했습니다」로 답하면 화면이 성공으로 읽고 입력을 지운다
      return MERGE_WAIT_INPUT_ONLY;
    }
    const expected = s.state;
    const generation = this.#c.waitGeneration(id);
    // 코멘트는 승인(진행)일 때만 따로 다룬다 — 그 외 답변은 본문 자체가 피드백이다
    const extra = note === null || note.trim() === '' || !APPROVE.has(norm(reply)) ? null : note.trim();
    const shown = extra === null ? reply : `${reply} + 코멘트: ${extra}`;
    log.info(`이슈 ${sessionRef(s)} 답변 주입(관리 API)`);
    notifier.sendSelf(`${PFX}(관리 페이지 답변) ${abbreviate(shown, 200)}`);
    events.emit(id, REPLY, `모니터 답변: ${abbreviate(shown, 200)}`, shown);
    this.#c.queue.submitFor(id, () => this.handleReply(id, reply, expected, generation, extra), this.#replySlot(s));
    return `${sessionRef(s)} 에 답변을 전달했습니다: ${abbreviate(shown, 80)}`; // 화면이 「전달했습니다」로 성공을 가린다(화면 계약)
  }

  /** `note`: 「진행」과 함께 온 코멘트(없으면 null) — `injectReply` 참고. */
  async handleReply(
    id: number,
    reply: string,
    expectedState: string | null,
    expectedGeneration: number,
    note: string | null,
    /** 피드백이라고 밝혀 쓴 글 — 「검증만 다시」로 읽지 않는다. */
    feedback = false,
    /** 병합 확인 버튼·화면 병합 버튼이 실어 온 head(N1). 글로 온 「병합」은 null — 확인 카드부터. */
    mergeSha: string | null = null,
  ): Promise<void> {
    const { sessions, events, notifier, git } = this.#c.d;
    const s = sessions.find(id);
    if (s === null || !isWaiting(s)) {
      return;
    }
    if (expectedState !== null && expectedState !== s.state) {
      // 같은 대기 단계에 답변이 두 번 들어왔다(두 번 누름, 메신저와 화면에서 함께): 앞 답변으로 단계가 이미 바뀌었으므로 버린다
      events.emit(id, INFO, `답변 무시 — 대상 단계(${expectedState})가 이미 ${s.state} 로 바뀜: ${abbreviate(reply, 80)}`);
      notifier.sendSelf(
        `${PFX}앞선 답변으로 단계가 바뀌어 이 답변은 적용하지 않았습니다: 「${abbreviate(reply, 60)}」\n현재 ${s.state} — 필요하면 다시 답해 주세요.`,
      );
      return;
    }
    if (expectedGeneration !== this.#c.waitGeneration(id)) {
      // 앞 답변(피드백 등) 처리가 끝나 같은 대기 상태로 돌아왔다: 이 답변은 새 결과를 보기 전에 접수된 것이라 적용하지 않는다
      events.emit(id, INFO, `답변 무시 — 앞 답변 처리 뒤 새 결과가 나옴: ${abbreviate(reply, 80)}`);
      notifier.sendSelf(
        `${PFX}앞 답변을 처리하는 사이 새 결과가 나와 이 답변은 적용하지 않았습니다: 「${abbreviate(reply, 60)}」\n` +
          `${sessionRef(s)} 새 결과를 확인하고 다시 답해 주세요.`,
      );
      return;
    }
    const raw = reply.trim();
    const key = norm(raw);

    // 화면 입력이 「이슈 …」 로 시작하면 명령으로 처리한다(메신저의 이슈 명령은 라우터가 먼저 받아 여기로 오지 않는다)
    if (raw.startsWith('이슈 ') || raw === '이슈') {
      notifier.sendSelf(PFX + (await this.#c.command.command(raw.slice(2).trim())));
      return;
    }
    if (STATUS.has(key)) {
      notifier.sendSelf(PFX + this.#c.command.statusText());
      return;
    }
    if (DIFF.has(key)) {
      const d =
        s.state === REVIEW_WAIT
          ? await git.diff(this.#c.dirOf(s), 6000)
          : s.state === MERGE_WAIT
            ? await this.#c.view.mergeWaitDiff(s) // PR 의 범위 diff(정한 것 (aa))
            : '(아직 수정 전입니다)';
      notifier.sendSelf(`${PFX}${sessionRef(s)} diff\n${d.trim() === '' ? '(변경 없음)' : d}`);
      return;
    }
    if (ABORT.has(key)) {
      await this.#c.abort.abort(s.id, '사용자 요청');
      return;
    }
    if (s.state === MERGE_WAIT) {
      // 병합 대기의 답(병합·피드백) — PR 전 갈래(「진행」 = 푸시, 그 밖 = 추가 수정)로 흘려보내지 않는다
      await this.#c.pr.wait.mergeWaitReply(s, raw, key, feedback, mergeSha);
      return;
    }
    if (!feedback && MERGE.has(key)) {
      // PR 전 대기로 온 「병합」: 피드백(설계 다시·추가 수정)으로 읽지 않는다
      events.emit(id, INFO, `PR 전 「병합」 답변 무시: ${abbreviate(raw, 80)}`);
      notifier.sendSelf(
        `${PFX}${sessionRef(s)} 는 아직 PR 전(${s.state})이라 병합할 수 없습니다. 병합 대기 중인 이슈라면 「병합 <대상>」(예: 병합 shop#1)으로 보내 주세요.`,
      );
      return;
    }
    if (s.state === REVIEW_WAIT && !feedback && isVerifyOnly(raw)) {
      // 수정 없이 검증만 다시: 플랫폼 검사 + 독립 리뷰어(새 세션). FAIL 이면 평소처럼 자동 재수정으로 이어진다
      events.emit(id, INFO, `검증 재실행 요청(코드 수정 없음): ${abbreviate(raw, 80)}`);
      try {
        await this.#c.verify.verify(s);
      } catch (e) {
        await this.#c.abort.fail(s, '검증 단계(재실행)', e);
      }
      return;
    }
    const approve = APPROVE.has(key);
    try {
      if (s.state === DESIGN_WAIT) {
        if (approve) {
          await this.#c.fix.fix(s, null, note);
        } else {
          await this.#c.analyze.reviseDesign(s, raw);
        }
      } else if (approve && note !== null) {
        // 코멘트가 붙은 진행: 반영되지 않은 요청을 둔 채 푸시하지 않는다 → 추가 수정·검증 뒤 다시 리뷰 확인
        // (리뷰 확인 자동이 켜져 있으면 그 검증이 통과·PASS 일 때 묻지 않고 올린다 — 모든 검증 회차에 같다)
        const then = this.#c.d.automation.autoReview()
          ? '수정·검증 뒤 통과·리뷰어 PASS 면 리뷰 확인 자동으로 바로 올림'
          : '수정·검증 뒤 다시 리뷰 확인';
        events.emit(id, INFO, `진행과 함께 온 코멘트 — 푸시 전에 반영합니다(${then})`);
        await this.#c.fix.fix(s, note, null);
      } else if (approve) {
        await this.#c.push.push(s);
      } else {
        await this.#c.fix.fix(s, raw, null);
      }
    } catch (e) {
      await this.#c.abort.fail(s, `${s.state} 단계`, e);
    }
  }
}
