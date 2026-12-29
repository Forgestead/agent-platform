import { log } from '@forgestead/agent-core/log.ts';

import type { AgentContext } from './agent-context.ts';
import { INFO, REPLY } from './event-bus.ts';
import { PFX } from './pr-shared.ts';
import { DESIGN_WAIT, isActive, isPrStage, type IssueSession, isWaiting, MERGE_WAIT, REVIEW_WAIT, sessionRef } from './session.ts';
import { abbreviate, ABORT, APPROVE, DIFF, isApproveOrVerify, isVerifyOnly, MERGE, MERGE_WAIT_INPUT_ONLY, norm, STATUS } from './texts.ts';

/** 확인 답변 받기(화면과 폰)와 처리. */
export class AgentReply {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /**
   * 답 처리의 작업 줄 자리: PR 단계(병합 대기)의 답은 자리를 기다리지 않는다 — 병합·상태·중단이 다른 이슈의 분석 뒤에 줄 서지 않게.
   * 피드백이면 그 안에서 PR_FIXING 으로 바꾸고, Claude 를 띄우는 `prFix` 는 자리를 기다린다(정한 것 (g)).
   */
  #replySlot(s: IssueSession): { readonly slot: boolean } {
    return { slot: !isPrStage(s) };
  }

  /**
   * 화면에서 넣는 답변(진행·중단·diff·상태·검증, 그 밖은 피드백).
   * `sessionId` 가 있으면 화면이 보고 있던 세션이 지금 대기 중일 때만 받는다(세션이 바뀐 뒤 잘못 적용되지 않게).
   * `note`: 「진행」과 함께 보낸 코멘트(입력칸에 글을 쓴 채 진행을 누른 경우). 설계 확인에서는 설계대로 수정하되
   * 코멘트를 추가 지시로 넘기고, 리뷰 확인에서는 푸시하지 않고 코멘트를 반영해 추가 수정한다(확인 안 된 변경이 올라가지 않게).
   * 돌려주는 값: 접수 결과 문구.
   */
  injectReply(text: string | null, sessionId: number | null = null, note: string | null = null): string {
    if (!this.#c.config.enabled) {
      return '이슈 에이전트가 비활성 상태입니다.';
    }
    const { sessions, events } = this.#c.d;
    const waiting = sessions.findWaiting();
    let s: IssueSession | null;
    if (sessionId !== null) {
      s = sessions.find(sessionId);
      if (s === null || !isActive(s)) {
        return `진행 중인 세션이 아닙니다(${sessionId}). 화면을 새로고침해 주세요.`;
      }
      if (!isWaiting(s)) {
        return `${sessionRef(s)}는 지금 ${s.state} 단계라 답변을 받지 않습니다.`;
      }
    } else if (waiting.length === 1) {
      s = waiting[0]!;
    } else if (waiting.length === 0) {
      return '확인을 기다리는 세션이 없습니다.';
    } else {
      return `확인 대기 중인 세션이 ${waiting.length}건입니다. 대상 세션을 지정해 주세요: ${waiting.map(sessionRef).join(', ')}`;
    }
    if (this.#c.queue.isBusy(s.id)) {
      return `${sessionRef(s)}의 이전 답변을 처리하는 중입니다. 잠시 후 다시 시도하세요.`;
    }
    const id = s.id;
    const reply = (text ?? '').trim();
    if (reply === '') {
      return '답변 내용이 비어 있습니다.';
    }
    if (s.state === MERGE_WAIT && MERGE.has(norm(reply))) {
      // 화면의 병합은 보여 준 head SHA 를 함께 보내는 「병합」 버튼(/api/issues-merge)으로만(정한 것 (ak))
      return '병합은 화면의 「병합」 버튼으로 해 주세요(보신 head를 확인하고 병합합니다).';
    }
    if (s.state === MERGE_WAIT && isApproveOrVerify(reply)) {
      // 병합 대기의 「진행」·「검증」은 아무 일도 하지 않는다 — 「전달했습니다」로 답하면 화면이 성공으로 읽고 입력을 지운다
      return MERGE_WAIT_INPUT_ONLY;
    }
    const expected = s.state;
    const generation = this.#c.waitGeneration(id);
    // 코멘트는 승인(진행)과 설계 확인(화면에서 고른 답)에서만 따로 다룬다 — 그 외 답변은 본문 자체가 피드백이다
    const takes = s.state === DESIGN_WAIT || APPROVE.has(norm(reply));
    const extra = note === null || note.trim() === '' || !takes ? null : note.trim();
    const shown = extra === null ? reply : `${reply} + 코멘트: ${extra}`;
    log.info(`이슈 ${sessionRef(s)} 답변 주입(관리 API)`);
    events.emit(id, REPLY, `모니터 답변: ${abbreviate(shown, 200)}`, shown);
    this.#c.queue.submitFor(id, () => this.handleReply(id, reply, expected, generation, extra), this.#replySlot(s));
    return `${sessionRef(s)}에 답변을 전달했습니다: ${abbreviate(shown, 80)}`; // 화면이 「전달했습니다」로 성공을 가린다(화면 계약)
  }

  /** `note`: 「진행」이나 설계 피드백과 함께 온 코멘트(없으면 null) — `injectReply` 참고. */
  async handleReply(
    id: number,
    reply: string,
    expectedState: string | null,
    expectedGeneration: number,
    note: string | null,
    /** 작업 중 대화로 온 피드백 — 「검증만 다시」 같은 명령으로 읽지 않는다. */
    feedback = false,
    /** 화면 병합 버튼이 실어 온 head(N1). 글로 온 답은 null — 글로는 병합하지 않는다. */
    mergeSha: string | null = null,
  ): Promise<void> {
    const { sessions, events, notifier, git } = this.#c.d;
    const s = sessions.find(id);
    if (s === null || !isWaiting(s)) {
      return;
    }
    if (expectedState !== null && expectedState !== s.state) {
      // 같은 대기 단계에 답변이 두 번 들어왔다(두 번 누름, PC 화면과 폰에서 함께): 앞 답변으로 단계가 이미 바뀌었으므로 버린다
      events.emit(id, INFO, `답변 무시 — 대상 단계(${expectedState})가 이미 ${s.state}로 바뀜: ${abbreviate(reply, 80)}`);
      notifier.send(
        `${PFX}앞선 답변으로 단계가 바뀌어 이 답변은 적용하지 않았습니다: 「${abbreviate(reply, 60)}」\n현재 ${s.state} — 필요하면 다시 답해 주세요.`,
      );
      return;
    }
    if (expectedGeneration !== this.#c.waitGeneration(id)) {
      // 앞 답변(피드백 등) 처리가 끝나 같은 대기 상태로 돌아왔다: 이 답변은 새 결과를 보기 전에 접수된 것이라 적용하지 않는다
      events.emit(id, INFO, `답변 무시 — 앞 답변 처리 뒤 새 결과가 나옴: ${abbreviate(reply, 80)}`);
      notifier.send(
        `${PFX}앞 답변을 처리하는 사이 새 결과가 나와 이 답변은 적용하지 않았습니다: 「${abbreviate(reply, 60)}」\n` +
          `${sessionRef(s)} 새 결과를 확인하고 다시 답해 주세요.`,
      );
      return;
    }
    const raw = reply.trim();
    const key = norm(raw);

    // 화면 입력이 「이슈 …」 로 시작하면 명령으로 처리한다
    if (raw.startsWith('이슈 ') || raw === '이슈') {
      notifier.send(PFX + (await this.#c.command.command(raw.slice(2).trim())));
      return;
    }
    if (STATUS.has(key)) {
      notifier.send(PFX + this.#c.command.statusText());
      return;
    }
    if (DIFF.has(key)) {
      const d =
        s.state === REVIEW_WAIT
          ? await git.diff(this.#c.dirOf(s), 6000)
          : s.state === MERGE_WAIT
            ? await this.#c.view.mergeWaitDiff(s) // PR 의 범위 diff(정한 것 (aa))
            : '(아직 수정 전입니다)';
      notifier.send(`${PFX}${sessionRef(s)} diff\n${d.trim() === '' ? '(변경 없음)' : d}`);
      return;
    }
    if (ABORT.has(key)) {
      await this.#c.abort.abort(s.id, '사용자 요청');
      return;
    }
    if (s.state === MERGE_WAIT) {
      // 병합 대기의 답(병합·피드백) — PR 전 갈래(「진행」 = 푸시, 그 밖 = 추가 수정)로 흘려보내지 않는다
      await this.#c.pr.wait.mergeWaitReply(s, raw, feedback, mergeSha);
      return;
    }
    if (!feedback && MERGE.has(key)) {
      // PR 전 대기로 온 「병합」: 피드백(설계 다시·추가 수정)으로 읽지 않는다
      events.emit(id, INFO, `PR 전 「병합」 답변 무시: ${abbreviate(raw, 80)}`);
      notifier.send(
        `${PFX}${sessionRef(s)}는 아직 PR 전(${s.state})이라 병합할 수 없습니다. 병합 대기가 되면 화면의 「병합」 버튼으로 병합합니다.`,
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
        if (s.designCheck !== null) {
          // 저장은 바로 뒤의 상태 전이가 함께 한다
          s.designCheck = approve && note === null && s.designCheck !== 'changed' ? 'approved' : 'changed';
        }
        if (approve) {
          await this.#c.fix.fix(s, null, note);
        } else {
          await this.#c.analyze.reviseDesign(s, note === null ? raw : `${raw}\n\n${note}`);
        }
      } else if (approve && note !== null) {
        // 코멘트가 붙은 진행: 반영되지 않은 요청을 둔 채 푸시하지 않는다 → 추가 수정·검증 뒤 다시 리뷰 확인
        // (리뷰 확인 자동이 켜져 있으면 그 검증이 통과·PASS 일 때 묻지 않고 올린다 — 모든 검증 회차에 같다)
        const then = this.#c.d.automation.autoReview()
          ? '수정·검증 뒤 통과·리뷰어 PASS면 리뷰 확인 자동으로 바로 올림'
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
