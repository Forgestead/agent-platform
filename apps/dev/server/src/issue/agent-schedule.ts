import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

import { errorText } from '../ops/alerts.ts';
import type { AgentContext } from './agent-context.ts';
import { ERROR, INFO, REPLY } from './event-bus.ts';
import { PFX } from './pr-shared.ts';
import {
  ANALYZING,
  CI_WAIT,
  FAILED,
  isWaiting,
  MERGE_WAIT,
  MERGING,
  NEW,
  PR_FIXING,
  PR_REVIEWING,
  REVIEW_WAIT,
  sessionRef,
} from './session.ts';
import { REASON_MERGE_UNKNOWN, reasonRestart } from './texts.ts';

/** 칸 고르기: 기동 때 정리, 다음 건 시작, 선분석 걸기, 한도가 풀린 뒤 잇기. */
export class AgentSchedule {
  readonly #c: AgentContext;

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /**
   * 기동 때 한 번: 작업 중이던 세션을 정리한다.
   * 작업 중(ANALYZING·FIXING·VERIFYING·PUSHING)이던 세션은 어디까지 했는지 알 수 없으므로 실패로 닫는다(다시 시작할 수 있다).
   * 확인 대기는 그대로 두고 답변을 계속 받는다. 선분석 중이던 세션은 아직 보여 준 것이 없으니 조용히 큐로 되돌린다.
   * PR 단계는 PR 이 살아 있으니 실패로 닫지 않는다: CI_WAIT·MERGE_WAIT 는 그대로 잇고, PR_FIXING·MERGING 은 병합 대기로(사람에게 — §11),
   * PR_REVIEWING 은 CI 확인으로 되돌린다(리뷰는 읽기 전용이라 남은 것이 없다).
   */
  async start(): Promise<void> {
    const { projects, sessions, events, git } = this.#c.d;
    projects.setOnAdded(() => this.#c.queue.submit(() => this.#c.intake.scan().then(() => {}))); // 대상 프로젝트가 추가되면 바로 스캔
    if (!this.#c.config.enabled) {
      log.info('GitHub 이슈 에이전트 비활성(ISSUE_ENABLED=false)');
      return;
    }
    this.#c.chat.recover();
    for (const active of sessions.findActiveAll()) {
      if (active.state === CI_WAIT || active.state === MERGE_WAIT) {
        events.emit(active.id, INFO, '봇 재기동 — PR 확인·병합 대기를 이어 갑니다');
        continue;
      }
      if (active.state === PR_REVIEWING) {
        // 리뷰가 끊겼다: CI 확인으로 되돌리되 CI 표시는 pending 으로 — 첫 확인이 병합·닫힘·남의 커밋을 본 뒤에야 다시 리뷰 차례로 집힌다
        // (통과 표시를 두면 꺼져 있던 동안 바뀐 PR 을 스캔이 먼저 집어 리뷰한다). 판정을 이미 적은 head 는 다시 리뷰하지 않는다
        events.emit(active.id, INFO, '봇 재기동 — PR 리뷰가 끊김: CI를 다시 확인한 뒤 이어 갑니다');
        active.ciState = 'pending';
        this.#c.transition(active, CI_WAIT);
        continue;
      }
      if (active.state === PR_FIXING) {
        // 수정이 끊겼다: PR 은 살아 있으니 실패로 닫지 않고 사람에게 — 안 올린 변경을 알린다(작업트리는 남긴다)
        const dir = git.sessionDir(active.projectPath, active.issueNumber);
        const local = existsSync(join(dir, '.git')) ? await git.changedFiles(dir).catch(() => [] as string[]) : [];
        const cur = sessions.find(active.id);
        if (cur === null || cur.state !== PR_FIXING) {
          continue;
        }
        events.emit(cur.id, ERROR, '봇 재기동으로 PR 수정이 끊김 — 병합 대기로 넘깁니다', local.join('\n'));
        this.#c.pr.wait.toMergeWait(cur, reasonRestart(local), { next: false });
        continue;
      }
      if (active.state === MERGING) {
        // 병합 호출이 끝났는지 모른다 — 기동 때 GitHub 를 부르지 않고 병합 대기로 되돌린다. 다음 확인(곧바로 — 확인 시각은 메모리라 비어 있다)이
        // 병합 여부를 본다. 시도 기록(merge_attempt_sha)은 둔다: 그 head 로 병합돼 있으면 버튼의 병합이다(N2)
        events.emit(active.id, INFO, '봇 재기동 — 병합 중이던 세션: 병합됐는지 다음 확인이 봅니다');
        this.#c.pr.wait.toMergeWait(active, REASON_MERGE_UNKNOWN, { next: false });
        continue;
      }
      if (!isWaiting(active)) {
        active.lastError = `봇 재기동으로 중단됨(상태 ${active.state})`;
        events.emit(active.id, ERROR, `봇 재기동으로 중단됨 (상태 ${active.state})`);
        this.#c.transition(active, FAILED);
        log.warn(`이슈 세션 ${sessionRef(active)} 재기동으로 FAILED 처리`);
        await this.#c.cleanup(active);
      } else {
        events.emit(active.id, INFO, '봇 재기동 — 대기 상태 유지, 답변을 계속 받습니다');
      }
    }
    const preparing = sessions.findPreparing();
    if (preparing !== null) {
      await this.#c.cleanup(preparing);
      events.emit(preparing.id, INFO, '봇 재기동 — 선분석 중단, 큐로 복귀');
      this.#c.chat.replay(preparing.id); // 새 에이전트 세션으로 다시 분석한다
      this.#c.transition(preparing, NEW);
    }
    log.info(
      `GitHub 이슈 에이전트 활성 — projects=[${projects.projects().join(', ')}] label=${this.#c.config.label} prefetch=${this.#c.config.prefetch}`,
    );
  }

  /**
   * 자리(동시 처리 수)가 남으면 CI 실패 수정 → PR 리뷰 → READY → NEW 순으로 다음 건을 시작한다. PR 을 올린 일의 CI 실패 수정과
   * CI 가 통과한 PR 의 리뷰가 새 이슈보다 먼저다(오래된 순). 선분석이 끝난(READY) 세션이 있으면 분석 없이 바로 설계안을 보여 주고, 없으면 NEW 세션을 분석한다.
   * 그다음 선분석을 할 수 있는지 본다.
   */
  startNextIfIdle(): void {
    const { usage, sessions } = this.#c.d;
    if (usage.isLimited()) {
      log.info(`Claude 사용량 한도(초기화 ${usage.limitUntilText()}) — 새 세션 시작 보류`);
      return; // 리셋 뒤 스캔 주기에서 다시 시도한다
    }
    this.#resumeAfterLimit(); // 한도로 멈춰 둔 세션부터 잇는다(자리를 세기 전에 — 다시 이은 세션도 활성 건이다)
    this.#c.chat.pumpAll(); // 한도 동안 받아 둔 말
    let slots = this.#c.concurrency - this.#c.activeCount();
    // 확인 중(#checking)인 세션도 집는다: 확인의 #apply('fix') 가 바로 여기를 부른다(확인 표시는 그 직후 지워진다)
    for (const s of sessions.findInStates([CI_WAIT])) {
      if (slots <= 0) {
        break;
      }
      if ((s.ciState !== 'failure' && s.ciState !== 'local_failure') || this.#c.queue.isBusy(s.id)) {
        continue;
      }
      if (this.#c.pr.fix.claimPrFix(s)) {
        slots -= 1;
        const id = s.id;
        this.#c.queue.submitFor(id, () => this.#c.pr.fix.prFix(id, { kind: 'ci' }));
      }
    }
    // CI 가 통과해 리뷰 차례를 기다리는 PR(통과 상태로 CI_WAIT 에 머문다)
    for (const s of sessions.findInStates([CI_WAIT])) {
      if (slots <= 0) {
        break;
      }
      if ((s.ciState !== 'success' && s.ciState !== 'local_success') || this.#c.queue.isBusy(s.id)) {
        continue;
      }
      if (this.#c.pr.review.claimPrReview(s)) {
        slots -= 1;
        const id = s.id;
        this.#c.queue.submitFor(id, () => this.#c.pr.review.prReview(id));
      }
    }
    for (let i = 0; i < slots; i++) {
      const ready = sessions.findReady();
      if (ready !== null) {
        const id = ready.id;
        this.#c.queue.submitFor(id, () => this.#c.analyze.present(id));
        break; // READY 는 1건뿐이고 보여 준 직후 상태가 바뀌므로 다음 차례에 다시 본다
      }
      const next = sessions.findNextNew();
      if (next === null) {
        break;
      }
      const id = next.id;
      if (!sessions.claimState(id, NEW, ANALYZING)) {
        break;
      }
      this.#c.queue.submitFor(id, () => this.#c.analyze.analyze(id));
    }
    this.prefetchIfPossible();
  }

  /**
   * 선분석: 자리가 다 찼고(특히 사용자 확인을 기다리는 중) 큐에 NEW 가 있으면, 다음 1건을 뒤에서 미리 분석해 READY 로 둔다.
   * 사용자에게는 자리가 날 때 보여 준다.
   */
  prefetchIfPossible(): void {
    const { sessions, usage } = this.#c.d;
    if (!this.#c.config.prefetch || this.#c.prefetchBusy || usage.isLimited()) {
      return;
    }
    if (this.#c.activeCount() < this.#c.concurrency) {
      return; // 자리가 남아 있으면 바로 분석한다
    }
    if (sessions.findReady() !== null || sessions.findPreparing() !== null) {
      return; // 선분석은 1건만 앞서 간다
    }
    const next = sessions.findNextNew();
    if (next === null) {
      return;
    }
    const id = next.id;
    this.#c.queue.submitSerial('issue-prefetch', async () => {
      this.#c.prefetchBusy = true;
      let abortedMidway = false;
      try {
        abortedMidway = await this.#c.analyze.preAnalyze(id);
      } catch (e) {
        log.error(`선분석 작업 오류: ${errorText(e)}`);
      } finally {
        this.#c.prefetchBusy = false;
      }
      if (abortedMidway) {
        this.prefetchIfPossible(); // 중단으로 빈 선분석 자리 — 다음 스캔·사용자 동작을 기다리지 않고 다음 건
      }
    });
  }

  /**
   * 사용량 한도가 풀리면 한도 때문에 리뷰 대기에 멈춰 둔 세션을 자동으로 잇는다 — `FIX` 는 같은 수정 세션을
   * 「이어서 진행」으로, `VERIFY` 는 검증을 다시. 사용자가 그 사이 직접 답했거나(상태가 바뀜) 작업 중이면 건너뛴다.
   */
  #resumeAfterLimit(): void {
    const { usage, sessions, events, notifier } = this.#c.d;
    if (this.#c.limitPaused.size === 0 || usage.isLimited()) {
      return;
    }
    for (const [id, kind] of [...this.#c.limitPaused]) {
      const s = sessions.find(id);
      if (s === null || s.state !== REVIEW_WAIT) {
        this.#c.limitPaused.delete(id); // 이미 사람이 진행·중단했거나 끝났다
        continue;
      }
      if (this.#c.queue.isBusy(id)) {
        continue;
      }
      this.#c.limitPaused.delete(id);
      const verify = kind === 'VERIFY';
      events.emit(id, REPLY, `자동 재개: 사용량 한도 초기화 → ${verify ? '검증 다시 실행' : '수정 이어서 진행'}`);
      notifier.send(
        `${PFX}사용량 한도가 초기화되어 ${sessionRef(s)} 작업을 자동으로 이어갑니다 (${verify ? '검증 재실행' : '수정 계속'}).`,
      );
      this.#c.queue.submitFor(id, async () => {
        const cur = sessions.find(id);
        if (cur === null || cur.state !== REVIEW_WAIT) {
          return;
        }
        try {
          if (verify) {
            await this.#c.verify.verify(cur);
          } else {
            await this.#c.fix.fix(
              cur,
              '이어서 진행 — 사용량 한도로 중단됐던 작업을 중단 지점부터 계속하세요. 이미 반영된 변경은 다시 하지 말고, 남은 항목을 마저 처리한 뒤 전체 기준으로 보고하세요.',
              null,
            );
          }
        } catch (e) {
          await this.#c.abort.fail(cur, `${cur.state} 단계(자동 재개)`, e);
        }
      });
    }
  }
}
