import { isSessionMissing, type RunResult, UsageLimitError } from '../agent/coding-agent.ts';
import { errorText } from '../ops/alerts.ts';
import { ERROR, INFO } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { messageOf, prBaseOf } from './pr-shared.ts';
import { abbreviate, REASON_LIMIT, reasonFixFailed } from './texts.ts';
import { allOk, checkStatus, report as checkReport } from './verify-report.ts';

/** PR 수정의 에이전트 차례와 수정 뒤 검사 명령(고침, 충돌 해결이 함께 쓴다). */
export class PrFixAgent {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /** PR 수정 세션 하나. 멈췄거나 사람에게 넘겼으면 null(부르는 쪽은 그대로 끝낸다). */
  async agentStep(id: number, label: string, prompt: string): Promise<RunResult | null> {
    const { events, notifier } = this.#c.d;
    try {
      const r = await this.#runPrAgent(id, label, prompt);
      if (this.#c.fix.stillFixing(id) === null) {
        return null;
      }
      if (r.error) {
        this.#c.fix.toWait(id, reasonFixFailed(r.text));
        return null;
      }
      return r;
    } catch (e) {
      if (this.#c.fix.stillFixing(id) === null) {
        return null; // 중단·GitHub 쪽 끝맺음이 프로세스를 끝냈다
      }
      if (e instanceof UsageLimitError) {
        notifier.notifyLimit(e);
        events.emit(id, ERROR, `${e.message} — 병합 대기로 넘깁니다(초기화 뒤 「피드백: 이어서 진행」)`, errorText(e));
        this.#c.fix.toWait(id, REASON_LIMIT);
        return null;
      }
      events.emit(id, ERROR, `PR 수정 세션 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
      this.#c.fix.toWait(id, reasonFixFailed(messageOf(e)));
      return null;
    }
  }

  /**
   * 같은 수정 세션을 잇는다. 이어 쓸 세션이 없으면(세션 기록이 지워짐) 새 세션 id 로 PR 맥락(범위 diff)을 앞에 붙여 처음부터
   * — 판별은 포트의 `isSessionMissing`(어댑터를 가져오지 않는다).
   */
  async #runPrAgent(id: number, label: string, prompt: string): Promise<RunResult> {
    const { git, events, sessions, prompts } = this.#c.d;
    const s = this.#c.fix.stillFixing(id);
    if (s === null) {
      throw new Error('PR 수정이 멈춤');
    }
    if (s.claudeSessionId !== null) {
      try {
        return await this.#c.host.runAgent(s, label, true, this.#c.config.fixTools, prompt, true);
      } catch (e) {
        if (!isSessionMissing(e)) {
          throw e;
        }
      }
    }
    const base = prBaseOf(s);
    const diff =
      s.headSha === null || base === ''
        ? '(없음)'
        : await git.rangeDiff(git.repoDir(s.projectPath), base, s.headSha, 20_000).catch(() => '(PR 변경을 읽지 못함)');
    const cur = this.#c.fix.stillFixing(id);
    if (cur === null) {
      throw new Error('PR 수정이 멈춤');
    }
    cur.claudeSessionId = this.#c.newId();
    sessions.update(cur);
    events.emit(id, INFO, `이어 쓸 수정 세션이 없어 새 세션(${cur.claudeSessionId})에 PR 맥락을 넣어 다시 시작합니다`);
    return this.#c.host.runAgent(cur, label, false, this.#c.config.fixTools, `${prompts.prFreshPrompt(cur, diff)}\n${prompt}`, true);
  }

  /** PR 수정 뒤 봇 검사(바뀐 파일 기준). 멈췄으면 null. */
  async checks(id: number, dir: string): Promise<{ readonly ok: boolean; readonly report: string } | null> {
    const { git, verifier, gate, events } = this.#c.d;
    const s = this.#c.fix.stillFixing(id);
    if (s === null) {
      return null;
    }
    const aborted = () => this.#c.fix.stillFixing(id) === null;
    const checks = gate.on(s.projectPath)
      ? await gate.runChecks(s, dir, aborted)
      : await verifier.runChecks(dir, s.projectPath, await git.changedFiles(dir), aborted);
    if (this.#c.fix.stillFixing(id) === null) {
      return null; // 멈춘 검사의 결과는 남기지 않는다
    }
    for (const c of checks) {
      events.emit(
        id,
        c.ok || c.skipped ? INFO : ERROR,
        `[${checkStatus(c)}] ${c.name}${c.skipped ? '' : ` (${Math.floor(c.elapsedMs / 1000)}s)`}`,
        c.output,
      );
    }
    return { ok: allOk(checks), report: checkReport(checks) };
  }
}
