import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { errorText } from '../ops/alerts.ts';
import { ERROR, INFO, REMOTE } from './event-bus.ts';
import type { MergeMethod } from './github-client.ts';
import { pickMethod } from './github-pulls.ts';
import type { PrContext } from './pr-context.ts';
import { clearAttempt, MERGE_KINDS, type MergeKind, messageOf, PFX, prBaseOf } from './pr-shared.ts';
import { sameProject } from './project-settings.ts';
import { CI_WAIT, DONE, type IssueSession, MERGE_WAIT, MERGING, PR_FIXING, PR_REVIEWING, sessionRef } from './session.ts';
import {
  abbreviate,
  REASON_AUTO_MERGE_HEAD,
  REASON_AUTO_MERGE_UNKNOWN,
  reasonAutoMergeFailed,
  reasonGateHeld,
  reasonMergeError,
  reasonMergeFailed,
  shortSha,
} from './texts.ts';

/** 병합을 시도한 쪽(`issue_session.merge_attempt_kind`). NULL(옛 행)은 human 으로 읽는다. */
type MergeAttemptKind = 'auto' | 'human';

/**
 * 병합 몸통(`mergeCore`)의 인자: 누가 시켰나와 어디서 왔나(그 사이 GitHub 쪽 병합을 누가 했는지 가릴 때 쓴다), 병합 방식,
 * 검사 명령으로 통과한 PR 인가(자동 병합의 보류 까닭 글).
 */
interface MergeRequest {
  readonly kind: MergeAttemptKind;
  readonly from: typeof PR_REVIEWING | typeof MERGE_WAIT;
  readonly method: MergeMethod;
  readonly local?: boolean;
}

/**
 * 응답을 받지 못한 자동 병합의 시도 기록이 남은 head 가 병합돼 있을 때, GitHub 의 병합 시각(`mergedAt`)이 시도 뒤 이만큼 안이면 그 시도의
 * 병합으로 본다(GitHub 이 요청을 늦게 끝냄). 더 뒤면 그동안 사람이 GitHub 에서 한 병합이다(PR #33 리뷰). 이 PC 와 GitHub 의 시계 차이를 넉넉히 둔다.
 */
const AUTO_ATTEMPT_WINDOW_MS = 2 * 60_000;

/** 병합 몸통(사람·자동이 함께 쓴다)과 병합 뒤 끝맺음. */
export class PrMerge {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * GitHub 에서 병합된 PR 을 누가 병합했나: 그 head 로 병합을 시도했으면(응답을 못 받았거나 재시작 — N2) 시도한 쪽(사람의 버튼·자동 병합),
   * 아니면 병합 대기 중이면 사람이 GitHub 에서, 그 밖(CI_WAIT·PR_REVIEWING·PR_FIXING)이면 봇이 부르지 않은 병합.
   * 이미 적어 둔 판정이 있으면(끝맺다가 재기동으로 끊겼다) 그것을 쓴다 — 되돌아온 병합 대기에서 다시 정하면 `unexpected` 가 `human_github` 로 덮인다.
   */
  mergeKindOf(s: IssueSession, from: string, head: string | null, mergedAt: Date | null = null): MergeKind {
    const written = MERGE_KINDS.find((k) => k === s.mergeKind);
    if (written !== undefined) {
      return written;
    }
    const other: MergeKind = from === MERGE_WAIT ? 'human_github' : 'unexpected';
    if (s.mergeAttemptSha !== null && head === s.mergeAttemptSha) {
      // 시도한 쪽(3.7.0): 자동 병합이 시도한 head 면 자동 병합. NULL(옛 행)은 사람의 버튼으로 읽는다
      if (s.mergeAttemptKind !== 'auto') {
        return 'human_button';
      }
      // 응답을 받지 못한 자동 병합의 head 를 한참 뒤에 누가 병합했으면 그 시도가 아니다 — 그동안 사람이 GitHub 에서 같은 head 로 병합했다
      // (PR #33 리뷰: 사람의 병합을 자동 병합으로 적으면 하루 상한·알림·통계가 틀린다). 병합 시각을 모르면 시도의 병합으로 본다
      const late =
        mergedAt !== null && s.mergeAttemptAt !== null && mergedAt.getTime() - s.mergeAttemptAt.getTime() > AUTO_ATTEMPT_WINDOW_MS;
      return late ? other : 'auto';
    }
    return other;
  }

  /** 병합 뒤: 이슈 코멘트·닫기 → 브랜치 지우기 → 작업트리 → DONE → 알림. 바깥 호출이 실패해도 DONE 으로 간다. 사람 병합(S12)도 이것을 부른다. */
  async afterMerge(id: number, mergeSha: string | null, kind: MergeKind, from: string): Promise<void> {
    const { sessions, events, github, notifier, projects } = this.#c.d;
    const s = sessions.find(id);
    if (s === null || s.state !== MERGING) {
      return;
    }
    const base = prBaseOf(s) || '?';
    // 끝맺다가 끊긴 세션(재기동 → 병합 대기 → 다음 확인이 다시 여기로): 적어 둔 판정·시각을 두고, 코멘트를 한 번 더 달지 않는다.
    // 닫기·브랜치·작업트리 정리는 다시 해도 같다
    const resumed = MERGE_KINDS.find((k) => k === s.mergeKind);
    let pauseNote = '';
    if (resumed !== undefined) {
      kind = resumed;
      events.emit(id, INFO, '병합 뒤 정리를 이어 갑니다(앞에서 끊김) — 이슈 코멘트는 다시 달지 않습니다');
    } else {
      s.mergedAt = new Date(this.#c.now());
      s.mergeSha = mergeSha;
      s.mergeKind = kind;
      sessions.update(s);
      if (kind === 'unexpected') {
        pauseNote = this.#pauseAfterUnexpected(s); // `merge_kind` 를 처음 unexpected 로 적는 이 자리 한 곳(재진입은 다시 걸지 않는다)
      }
      try {
        // 이슈는 PR 이 세션의 기준 브랜치에 병합되면 닫는다 — 닫는 낱말은 기본 브랜치 병합에서만 먹으므로 봇이 닫는다
        await github.comment(
          s.projectPath,
          s.issueNumber,
          `:robot: \`${base}\` 에 병합됨 (#${s.prNumber}, ${shortSha(mergeSha)})\n\n_${this.#c.host.agentName()} 이슈 에이전트_`,
        );
      } catch (e) {
        events.emit(id, ERROR, `이슈 코멘트 실패: ${abbreviate(messageOf(e), 200)}`);
      }
    }
    try {
      await github.closeIssue(s.projectPath, s.issueNumber);
      events.emit(id, REMOTE, `이슈 #${s.issueNumber} 닫음`);
    } catch (e) {
      events.emit(id, ERROR, `이슈 닫기 실패: ${abbreviate(messageOf(e), 200)}`);
    }
    if (this.#c.d.automation.deleteBranch() && s.branchName !== null) {
      const opts = await github.mergeOptions(s.projectPath).catch(() => null);
      if (opts?.deleteBranchOnMerge === true) {
        events.emit(id, INFO, `저장소 설정(병합 뒤 브랜치 자동 삭제)이 ${s.branchName} 을(를) 지웁니다`);
      } else {
        try {
          const gone = await github.deleteBranch(s.projectPath, s.branchName);
          events.emit(id, REMOTE, gone ? `브랜치 ${s.branchName} 지움` : `브랜치 ${s.branchName} 이(가) 이미 없음`);
        } catch (e) {
          events.emit(id, ERROR, `브랜치 지우기 실패: ${abbreviate(messageOf(e), 200)}`);
        }
      }
    }
    await this.#c.host.cleanup(s);
    const cur = sessions.find(id) ?? s;
    this.#c.host.transition(cur, DONE);
    // 병합 호출 중·정리 중(MERGING)에 온 중단은 적용할 것이 없다 — DONE 뒤에는 중단 요청을 받지 않으니 여기서 지우면 표시가 남지 않는다
    if (this.#c.abortRequested.delete(id)) {
      events.emit(id, INFO, '중단 요청이 늦어 이미 병합됨 — 병합 뒤 정리를 마쳤습니다'); // 정한 것 (ah)
    }
    let note = '';
    try {
      const dev = await projects.devBranch(s.projectPath);
      if (base !== dev) {
        note = `\n${base} 에 들어간 수정입니다 — 개발 브랜치(${dev})에도 반영이 필요한지 확인하세요.`;
      }
    } catch {
      // 안내만 빠진다
    }
    notifier.sendSelf(
      kind === 'unexpected'
        ? `${PFX}예상하지 못한 병합 ${sessionRef(s)} — 봇이 부르지 않은 병합(${resumed !== undefined ? '재기동 전에 확인' : `${from} 중`}). 이슈·브랜치·작업트리를 정리했습니다. PR: ${s.prUrl ?? ''}${pauseNote}`
        : `${PFX}완료 ${sessionRef(s)} ${kind === 'auto' ? '자동 병합' : '병합'} → ${base} (${shortSha(mergeSha)}) — ${s.issueTitle}\nPR: ${s.prUrl ?? ''}${note}`,
    );
    this.#c.host.startNextIfIdle();
  }

  /**
   * 예상하지 못한 병합(봇이 부르지 않았는데 병합됨, 계획 9-5): 자동 병합 모드가 on 이면 이 저장소의 자동 병합을 멈추고(같은 저장소는 한 항목),
   * off·observe 면 멈추지 않는다(경고 알림만). 돌려주는 값: 알림 끝에 붙일 줄(없으면 빈 글).
   */
  #pauseAfterUnexpected(s: IssueSession): string {
    const { automation, events } = this.#c.d;
    if (automation.autoMerge() !== 'on') {
      return '';
    }
    const added = automation.pauseMerge(
      s.projectPath,
      `예상하지 못한 병합 ${sessionRef(s)} — 봇이 부르지 않았는데 병합됨`,
      new Date(this.#c.now()),
    );
    events.emit(
      s.id,
      INFO,
      added
        ? `이 저장소(${s.projectPath})의 자동 병합을 멈춤`
        : `이 저장소(${s.projectPath})의 자동 병합은 이미 멈춰 있음(또는 멈춘 목록을 읽지 못함)`,
    );
    return added
      ? `\n⚠️ 이 저장소의 자동 병합을 멈췄습니다 — 사람이 직접 병합했다면 설정 → 이슈 자동화에서 다시 켜면 됩니다.`
      : `\n⚠️ 이 저장소의 자동 병합은 멈춰 있습니다(설정 → 이슈 자동화).`;
  }

  /**
   * 사람의 병합을 감싼다: 예상하지 못한 예외로 MERGING 에 남지 않게 사람에게(병합 호출이 나갔는지 모르니 시도 기록은 둔다 — 다음 확인이 본다).
   * 어떻게 끝나든 중단 표시를 지운다(N5) — 남은 표시가 다음 피드백 수정을 「중단됨」으로 읽게 하지 않게.
   */
  async mergeGuarded(s: IssueSession, sha: string): Promise<void> {
    const { events, sessions } = this.#c.d;
    const id = s.id;
    try {
      await this.#humanMerge(s, sha);
    } catch (e) {
      events.emit(id, ERROR, `병합 처리 오류: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      const cur = sessions.find(id);
      if (cur !== null && cur.state === MERGING) {
        if (this.#c.abortRequested.has(id)) {
          this.#c.wait.abortNotApplied(cur); // 병합 호출이 나갔는지 모른다 — 닫으면 병합된 PR 을 놓친다
        }
        this.#c.wait.toMergeWait(cur, reasonMergeError(messageOf(e)));
      }
    } finally {
      this.#c.abortRequested.delete(id);
    }
  }

  /**
   * 사람의 병합(§5 「병합」): 확인한 head 가 지금 head 일 때만, 그 SHA 로 병합 API 를 부른다 — 그 사이 들어온 커밋이 있으면 GitHub 이 409 로 거부한다.
   * 결과: 병합됨 → 끝맺음(human_button) / 실패인데 다시 읽으니 병합돼 있음 → 병합된 head 가 시도한 SHA 면 같음, 아니면 GitHub 에서의 병합 / 409 → CI 를 다시 본다 / 응답 모름 → CI 를 다시 보고
   * 시도 기록을 둔다(N2 — 다음 확인이 그 head 로 병합된 것을 보면 human_button) / 405·422·403·그 밖 → 까닭과 함께 병합 대기(N3).
   * Claude 를 쓰지 않으므로 사용량 한도와 상관없이 돈다(정한 것 (u)).
   */
  async #humanMerge(s: IssueSession, sha: string): Promise<void> {
    const { github, events, notifier, projects } = this.#c.d;
    const id = s.id;
    if (s.headSha === null || sha !== s.headSha || s.prNumber === null) {
      const seen = shortSha(sha) || '없음';
      events.emit(id, INFO, `병합하지 않음 — 확인한 head(${seen})가 지금 head(${shortSha(s.headSha)})와 다름`);
      notifier.sendSelf(
        `${PFX}⚠️ 병합하지 않았습니다 ${sessionRef(s)} — 확인하신 head(${seen})가 지금 PR head(${shortSha(s.headSha)})와 다릅니다. ` +
          '최근 병합 대기 알림을 보고 다시 답해 주세요.',
      );
      return;
    }
    this.#c.host.transition(s, MERGING);
    const method = pickMethod(projects.mergeMethod(s.projectPath), await github.mergeOptions(s.projectPath).catch(() => null));
    await this.mergeCore(id, sha, { kind: 'human', from: MERGE_WAIT, method });
  }

  /**
   * 병합 몸통(사람·자동이 함께 쓴다 — 계획 9-5). 부르기 전에 세션은 MERGING 이다(자동 병합은 시도 기록도 이미 적었다).
   * 다시 읽어 중단이면 보내지 않음 → (자동이면 모드 on·자동화·멈춤을 한 번 더) → 시도 기록 → 병합 요청 → 결과로 나눈다.
   * 실패 뒤 다시 읽어 병합돼 있으면 `mergeKindOf`(시도한 head 면 시도한 쪽, 아니면 출발 상태로 — 자동이면 PR_REVIEWING 이라 unexpected).
   * 사람의 409·결과 모름은 CI 를 다시 보고, 자동 병합의 실패는 늘 사람에게(병합 대기 — CI 확인으로 돌려 다시 병합하지 않는다).
   */
  async mergeCore(id: number, sha: string, req: MergeRequest): Promise<void> {
    const { github, events, notifier, sessions } = this.#c.d;
    const auto = req.kind === 'auto';
    const method = req.method;
    let cur = sessions.find(id);
    if (cur === null || cur.state !== MERGING || cur.prNumber === null) {
      return;
    }
    const number = cur.prNumber;
    const base = prBaseOf(cur);
    if (!auto && cur.mergeAttemptKind === 'auto' && cur.mergeAttemptSha !== null) {
      // 응답을 받지 못한 자동 병합의 시도 기록이 남아 있다(PR #33 리뷰): GitHub 이 그 요청을 늦게 끝냈을 수 있다. 사람의 요청을 보내기 전에
      // 한 번 읽어 이미 병합돼 있으면 보내지 않고 그 병합으로 끝맺는다 — 시도 기록을 사람 것으로 덮은 뒤 405 를 받으면 자동 병합이
      // 사람의 버튼으로 적히고 하루 상한에서 빠진다. 읽지 못하면 평소대로 보낸다(병합돼 있으면 GitHub 이 거부하고 아래에서 다시 읽는다)
      const st = await github.pullStatus(cur.projectPath, number).catch(() => null);
      cur = sessions.find(id);
      if (cur === null || cur.state !== MERGING) {
        return;
      }
      if (st?.merged === true) {
        events.emit(id, REMOTE, `병합 요청 전에 읽어 보니 이미 병합됨 (${shortSha(st.mergeCommitSha)}) — 요청을 보내지 않습니다`);
        await this.afterMerge(id, st.mergeCommitSha, this.mergeKindOf(cur, req.from, st.headRefOid, st.mergedAt ?? null), req.from);
        return;
      }
    }
    if (auto) {
      // 기준 브랜치 되감기(남는 위험 ⑫, 3.9.0): 관문은 리뷰가 고정한 merge-base 로 위험·크기를 봤다. 그 커밋이 지금 기준 브랜치에 없으면
      // (강제 푸시로 되감김) GitHub 의 병합에 관문이 보지 않은 커밋이 들어가니 보내지 않는다. 확인하지 못해도 보내지 않는다
      const rewound = await this.#baseRewound(cur, sha, base);
      cur = sessions.find(id);
      if (cur === null || cur.state !== MERGING) {
        return;
      }
      if (rewound !== null) {
        events.emit(id, INFO, `자동 병합 요청을 보내지 않음 — ${rewound}`);
        clearAttempt(cur);
        this.#c.wait.toMergeWait(cur, reasonGateHeld([rewound], req.local === true));
        return;
      }
    }
    if (this.#c.abortRequested.delete(id)) {
      // 병합 방식을 읽는 사이 온 중단(I3): 병합 요청을 보내기 전이니 병합하지 않고 닫는다
      events.emit(id, INFO, '중단 요청 — 병합 요청을 보내기 전이라 병합하지 않습니다');
      clearAttempt(cur);
      await this.#c.wait.abortPr(cur, '사용자 요청');
      return;
    }
    if (auto) {
      // 병합 요청 바로 앞(Q5-6): 관문 뒤에 모드·자동화를 껐거나 이 저장소를 멈췄으면 보내지 않는다
      const changed = this.#autoMergeWithdrawn(cur);
      if (changed !== null) {
        events.emit(id, INFO, `자동 병합 요청을 보내지 않음 — ${changed}`);
        clearAttempt(cur);
        this.#c.wait.toMergeWait(cur, reasonGateHeld(['설정이 바뀜'], req.local === true));
        return;
      }
    } else {
      // 시도한 SHA·시각을 먼저 남긴다(N2): 응답을 못 받거나 재시작해도 그 head 로 병합된 것을 보면 이 버튼의 병합으로 적는다
      cur.mergeAttemptSha = sha;
      cur.mergeAttemptAt = new Date(this.#c.now());
      cur.mergeAttemptKind = 'human';
      sessions.update(cur);
    }
    events.emit(id, REMOTE, `${auto ? '자동 병합' : '병합'} 요청 PR #${number} head ${shortSha(sha)} → ${base} (${method})`);
    const out = await github.mergePullRequest(cur.projectPath, number, sha, method); // 예외를 던지지 않는다(응답 코드로 나눈다)
    if (out.merged) {
      await this.afterMerge(id, out.sha, auto ? 'auto' : 'human_button', req.from);
      return;
    }
    events.emit(id, ERROR, `${auto ? '자동 병합' : '병합'} 실패(${out.status} ${out.kind}): ${abbreviate(out.message, 300)}`);
    // 응답을 못 받았거나 그 사이 GitHub 에서 병합됐을 수 있다 — 정말 병합되지 않았는지 다시 읽는다
    const st = await github.pullStatus(cur.projectPath, number).catch(() => null);
    if (st?.merged === true) {
      // 병합된 head 가 시도한 SHA 일 때만 이 시도의 병합이다 — 그 사이 들어온 커밋째 GitHub 에서 병합됐으면(409 뒤) 본 head 가 아니다
      await this.afterMerge(id, st.mergeCommitSha, this.mergeKindOf(cur, req.from, st.headRefOid, st.mergedAt ?? null), req.from);
      return;
    }
    cur = sessions.find(id);
    if (cur === null || cur.state !== MERGING) {
      return;
    }
    // 병합 호출 중에 온 중단(정한 것 (ah)): 병합되지 않은 것이 확실할 때만 닫는다 — GitHub 이 거부했을 때다.
    // 응답을 못 받았으면(UNKNOWN) 다시 읽어 「아직 병합 전」이어도 닫지 않는다: GitHub 이 요청을 받아 늦게 병합을 끝낼 수 있고,
    // 닫으면 끝난 세션이라 병합된 PR 을 더 보지 않는다(이슈가 열린 채 남고 시도 기록도 사라진다)
    if (this.#c.abortRequested.delete(id)) {
      if (out.kind !== 'UNKNOWN') {
        clearAttempt(cur);
        await this.#c.wait.abortPr(cur, '사용자 요청');
        return;
      }
      this.#c.wait.abortNotApplied(cur);
    }
    if (auto) {
      // 자동 병합의 실패는 사람에게. 결과를 모르면 시도 기록을 둔다 — 다음 확인이 그 head 로 병합된 것을 보면 자동 병합으로 적는다
      if (out.kind === 'UNKNOWN') {
        this.#c.wait.toMergeWait(cur, REASON_AUTO_MERGE_UNKNOWN);
        return;
      }
      clearAttempt(cur); // GitHub 이 거부했다 — 이 시도로는 병합되지 않는다
      this.#c.wait.toMergeWait(cur, out.kind === 'HEAD_CHANGED' ? REASON_AUTO_MERGE_HEAD : reasonAutoMergeFailed(out.status, out.message));
      return;
    }
    if (out.kind === 'UNKNOWN' || out.kind === 'HEAD_CHANGED') {
      // head 가 바뀌었거나 결과를 모른다: CI 를 다시 본다 — 새 커밋이면 다음 확인이 「다른 커밋」으로 다시 묻고, 병합돼 있으면 끝맺는다.
      // 결과를 모르는 채 같은 head 면 시도 기록이 남아 있어, CI 가 통과·실패 어느 쪽이든 리뷰·자동 수정 없이 병합 대기로 돌아온다(`mergeTried`)
      if (out.kind === 'HEAD_CHANGED') {
        clearAttempt(cur); // GitHub 이 거부했다 — 이 시도로는 병합되지 않는다
      }
      cur.ciState = 'pending';
      cur.ciSince = new Date(this.#c.now());
      cur.ciDetail = null;
      cur.waitReason = null;
      this.#c.host.transition(cur, CI_WAIT);
      const why =
        out.kind === 'HEAD_CHANGED' ? 'PR head 가 바뀌었습니다' : `결과를 알 수 없습니다${out.status > 0 ? `(${out.status})` : ''}`;
      notifier.sendSelf(`${PFX}⚠️ 병합하지 못함 ${sessionRef(cur)} — ${why}. CI 를 다시 확인한 뒤 병합 대기로 알립니다.`);
      this.#c.host.startNextIfIdle();
      return;
    }
    clearAttempt(cur);
    this.#c.wait.toMergeWait(cur, reasonMergeFailed(out.status, out.message));
  }

  /**
   * 자동 병합 요청을 보내기 바로 앞에서 다시 보는 것(Q5-6): 모드가 on 이 아니게 됐다 · PR 뒤 자동화를 껐다(설정·세션) · 이 저장소를 멈췄다
   * (멈춘 목록이 깨졌으면 멈춘 것으로 본다). 그대로면 null, 아니면 무엇이 바뀌었는지 한 줄.
   */
  /** 관문이 본 merge-base(이 head 의 리뷰 행 `base_sha`)가 지금 `origin/<기준>` 의 조상이 아니면 그 까닭, 맞으면 null. 확인하지 못해도 까닭. */
  async #baseRewound(s: IssueSession, head: string, base: string): Promise<string | null> {
    const { git, reviews } = this.#c.d;
    const row = reviews.latestForHead(s.id, head);
    const dir = git.sessionDir(s.projectPath, s.issueNumber);
    if (row === null || base === '' || !existsSync(join(dir, '.git'))) {
      return '기준 브랜치를 확인하지 못함';
    }
    try {
      await git.fetchBase(dir, base);
      return (await git.isAncestor(dir, row.baseSha, `origin/${base}`)) ? null : '기준 브랜치가 되감김';
    } catch {
      return '기준 브랜치를 확인하지 못함';
    }
  }

  #autoMergeWithdrawn(s: IssueSession): string | null {
    const { automation } = this.#c.d;
    if (automation.autoMerge() !== 'on') {
      return `자동 병합 모드가 ${automation.autoMerge()} 로 바뀜`;
    }
    if (!this.#c.host.prAutomationOn() || !s.prAutomation) {
      return 'PR 뒤 자동화가 꺼짐';
    }
    const paused = automation.mergePausedRead();
    if (!paused.ok) {
      return '멈춘 저장소 목록을 읽지 못함';
    }
    if (paused.list.some((p) => sameProject(p.project, s.projectPath))) {
      return '이 저장소의 자동 병합이 멈춤';
    }
    return null;
  }
}
