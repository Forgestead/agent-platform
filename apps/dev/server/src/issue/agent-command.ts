import type { AgentContext } from './agent-context.ts';
import { DISABLED } from './agent-deps.ts';
import { INFO } from './event-bus.ts';
import { PFX } from './pr-shared.ts';
import { DESIGN_WAIT, holdsSlot, isPrStage, type IssueSession, MERGE_WAIT, sessionRef, waitsOnPr } from './session.ts';
import { abbreviate, ABORT, abortChooseText, norm, splitSessionRef, STATUS } from './texts.ts';

export const HELP = `이슈 에이전트 명령:
• 이슈 상태 — 진행 중 세션/큐 현황
• 이슈 목록 — 최근 세션 10건
• 이슈 <owner/repo#123 | repo#123 | 이슈 URL> — 해당 이슈 수동 시작
• 이슈 스캔 — 라벨 이슈 즉시 스캔
• 이슈 프로젝트 [추가|삭제 owner/repo] — 대상 프로젝트 보기/추가/삭제
• 이슈 중단 [repo#n] — 진행 중·대기열 세션 중단
확인 대기 중 자기방 답변: 진행 / 중단 / diff / 상태 / 피드백: (문장) — 그 외 메시지는 무시(대시보드에선 접두어 없이 피드백)`;

/** `이슈 …` 명령, 상태 글, 확인 대기 재촉. */
export class AgentCommand {
  readonly #c: AgentContext;

  /** 세션별 마지막 확인 재촉 시각(메모리 — 다시 띄우면 한 번 더 알린다). */
  readonly #lastRemindAt = new Map<number, number>();

  constructor(c: AgentContext) {
    this.#c = c;
  }

  /**
   * `이슈 <하위 명령>` 처리. 돌려주는 글은 부르는 쪽이 그대로 보낸다.
   * 하위 명령: 상태 | 중단 | 스캔 | 목록 | 프로젝트 … | <owner/repo#번호 | repo#번호 | 이슈 URL>
   */
  async command(rest: string | null): Promise<string> {
    if (!this.#c.config.enabled) {
      return DISABLED;
    }
    const { projects, sessions } = this.#c.d;
    const r = (rest ?? '').trim();
    const key = norm(r);
    if (key === '' || key === '도움말' || key === 'help') {
      return HELP;
    }
    if (STATUS.has(key)) {
      return this.statusText();
    }
    if (key === '목록' || key === 'list') {
      return this.#listText();
    }
    if (key === '스캔' || key === 'scan') {
      const added = await this.#c.intake.scan();
      return added > 0
        ? `이슈 스캔 완료 — ${added}건 큐 추가.`
        : `이슈 스캔 완료 — 새 이슈 없음(대상 ${projects.projects().length}개 프로젝트, 라벨 '${this.#c.config.label}').`;
    }
    if (key === '프로젝트' || key === 'projects') {
      const list = projects.projects();
      return `대상 프로젝트(${list.length}개): ${list.join(', ')}\n추가: 이슈 프로젝트 추가 owner/repo · 삭제: 이슈 프로젝트 삭제 owner/repo`;
    }
    if (r.startsWith('프로젝트 ')) {
      const body = r.slice(5).trim();
      const gap = body.search(/\s/);
      const sub = norm(gap < 0 ? body : body.slice(0, gap));
      const arg = gap < 0 ? '' : body.slice(gap).trimStart();
      if (sub === '추가' || sub === 'add') {
        return projects.addProject(arg);
      }
      if (sub === '삭제' || sub === '제거' || sub === 'remove') {
        return projects.removeProject(arg);
      }
    }
    if (ABORT.has(key) || r.startsWith('중단 ')) {
      const targets = sessions.findAbortable(); // 대기열(NEW·PREPARING·READY) 포함
      if (targets.length === 0) {
        return '진행 중인 이슈가 없습니다.';
      }
      const split = r.startsWith('중단 ') ? splitSessionRef(r.slice(3), targets) : null;
      if (split !== null) {
        return this.#c.abort.requestAbort(split.sessionId, '사용자 요청');
      }
      if (targets.length === 1) {
        return this.#c.abort.requestAbort(targets[0]!.id, '사용자 요청');
      }
      return abortChooseText(targets);
    }
    return this.#c.intake.startManual(r);
  }

  statusText(): string {
    const { sessions } = this.#c.d;
    const active = sessions.findActiveAll();
    let out: string;
    if (active.length === 0) {
      out = `진행 중인 이슈: 없음 (동시 ${this.#c.concurrency}건)`;
    } else {
      // 칸(동시 처리 수)은 CI_WAIT·MERGE_WAIT 를 빼고 센다 — 칸을 쥐지 않는 PR 단계는 따로 적는다(리뷰·수정 중인 PR 은 칸 쪽에만)
      const slots = active.filter(holdsSlot).length;
      const pr = active.filter(waitsOnPr).length;
      out = `진행 중 ${slots}/${this.#c.concurrency}건${pr > 0 ? ` · PR 진행 ${pr}건` : ''}`;
      for (const s of active) {
        out +=
          `\n• ${sessionRef(s)} — ${abbreviate(s.issueTitle, 50)}` +
          `\n  상태: ${s.state}${this.#c.queue.isBusy(s.id) ? ' (작업 중)' : ''} · 피드백 ${s.feedbackRounds}회`;
        if (s.branchName !== null) {
          out += ` · 브랜치 ${s.branchName}`;
        }
        if (isPrStage(s) && s.prNumber !== null) {
          out += ` · PR #${s.prNumber}`;
        }
        if (s.state === MERGE_WAIT && s.waitReason !== null) {
          out += ` · 까닭: ${abbreviate(s.waitReason, 60)}`;
        }
      }
    }
    const ready = sessions.findReady();
    const preparing = sessions.findPreparing();
    const next = ready ?? preparing ?? sessions.findNextNew();
    const mark = ready !== null ? ' (설계 준비됨)' : preparing !== null ? ' (선분석 중)' : '';
    return `${out}\n다음 대기: ${next === null ? '없음' : `${sessionRef(next)} — ${next.issueTitle}${mark}`}`;
  }

  #listText(): string {
    const list = this.#c.d.sessions.recent(10);
    if (list.length === 0) {
      return '세션 이력이 없습니다.';
    }
    let out = '최근 세션:';
    for (const s of list) {
      out += `\n• ${sessionRef(s)} [${s.state}] ${s.issueTitle}`;
      if (s.prUrl !== null && s.prUrl.trim() !== '') {
        out += `\n   PR: ${s.prUrl}`;
      }
    }
    return out;
  }

  /** 확인 대기가 길어진 세션을 다시 알린다(주기적으로 불린다). */
  remindWaiting(): void {
    if (!this.#c.config.enabled) {
      return;
    }
    for (const w of this.#c.d.sessions.findWaiting()) {
      if (w.state === MERGE_WAIT) {
        continue; // 병합 대기는 세션마다 재촉하지 않고 하루 한 번 묶어서(#mergeDigest)
      }
      if (!this.#c.queue.isBusy(w.id)) {
        this.#remindIfStale(w);
      }
    }
    this.#c.pr.wait.mergeDigest();
  }

  /** 확인 대기가 길어지면(기본 4시간) 그 간격으로 다시 알린다. 뒤에서 큐가 막혀 있는 것을 사용자가 알 수 있게. */
  #remindIfStale(s: IssueSession): void {
    const remindMs = this.#c.config.waitRemindMs;
    if (remindMs <= 0) {
      return;
    }
    const now = this.#c.now();
    const waitedMs = now - s.updatedAt.getTime();
    const last = this.#lastRemindAt.get(s.id) ?? 0;
    if (waitedMs < remindMs || now - last < remindMs) {
      return;
    }
    this.#lastRemindAt.set(s.id, now);
    const hours = Math.max(1, Math.floor(waitedMs / 3_600_000));
    const next = this.#c.view.nextSession();
    const what = s.state === DESIGN_WAIT ? '설계안 확인' : '변경 내용 리뷰';
    this.#c.d.events.emit(s.id, INFO, `확인 대기 ${hours}시간 경과 — 리마인더 발송`);
    this.#c.notifyWait(
      s,
      `${PFX}⏰ ${sessionRef(s)} ${what}을 ${hours}시간째 기다리고 있습니다.` +
        (next !== null ? ` 뒤에 ${sessionRef(next)} 이(가) 대기 중입니다.` : '') +
        `\n답변: 진행 / 중단 / 피드백: …  (대시보드 :${this.#c.d.port}/agent#s=${s.id})`,
    );
  }
}
