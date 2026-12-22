import { homedir } from 'node:os';
import { dirname } from 'node:path';

import { realPathOr } from '@forgestead/agent-core/platform/real-path.ts';

import { type ReviewPass, type ReviewRun, UsageLimitError } from '../agent/coding-agent.ts';
import type { ReviewLevel } from '../api/agent.ts';
import { errorText } from '../ops/alerts.ts';
import { CLAUDE, ERROR, INFO } from './event-bus.ts';
import type { PrContext } from './pr-context.ts';
import { REVIEW_ATTEMPTS } from './pr-review-run.ts';
import { doneLine, messageOf } from './pr-shared.ts';
import { CI_WAIT, type IssueSession } from './session.ts';
import { abbreviate, reasonReviewBroken } from './texts.ts';

/** PR 리뷰 세션 한 번: 리뷰 실행, 실패와 한도 처리, 격리할 자리. */
export class PrReviewAgent {
  readonly #c: PrContext;

  constructor(c: PrContext) {
    this.#c = c;
  }

  /**
   * 리뷰 세션을 돌린다. 주 차례가 온전하지 않으면(`ran=false`·지적을 읽지 못함) 한 번 더 — 앞에서 온전했던 규칙 차례는 다시 돌리지 않는다.
   * 돌려주는 값: 판정에 쓸 차례들(두 번 다 온전하지 않으면 마지막 것 — 판정이 「없음」이 된다).
   * null = 물러났거나(중단·끝맺음이 세션을 끝냄) 여기서 이미 처리했다: 사용량 한도 → CI_WAIT(통과 상태 그대로 — 한도가 풀리면 다시 집힌다),
   * 시간 초과·오류 → 병합 대기.
   */
  async runReview(
    id: number,
    dir: string,
    base: string,
    level: ReviewLevel,
    rules: string | null,
    round: number,
  ): Promise<readonly ReviewPass[] | null> {
    const { events, agent, notifier } = this.#c.d;
    const models = this.#c.d.models();
    const label = `PR 리뷰 ${round}회차`;
    let keptRules: ReviewPass | null = null;
    let last: readonly ReviewPass[] = [];
    for (let attempt = 1; attempt <= REVIEW_ATTEMPTS; attempt++) {
      if (this.#c.review.stillReviewing(id) === null) {
        return null; // 끊긴 리뷰의 결과로 다시 돌리지 않는다(중단 뒤에 리뷰 세션이 하나 더 뜨지 않게)
      }
      const reviewSession = this.#c.newId();
      this.#c.reviewSessions.set(id, reviewSession);
      // 실행 이름은 「PR 리뷰」로 시작한다 — 화면 스테퍼가 리뷰 칸으로 묶는다(화면 계약)
      events.emit(
        id,
        CLAUDE,
        `▶ ${label} 시작 (${models.reviewModel}/${models.reviewEffort}, 새 세션, 수준 ${level}${attempt > 1 ? ', 다시' : ''})`,
        `리뷰 범위: ${base}...HEAD${rules === null ? '' : `\n\n--- 맞춤 규칙 ---\n${rules}`}`,
      );
      let run: ReviewRun;
      try {
        run = await agent.review({
          cwd: dir,
          sessionId: reviewSession,
          base,
          level,
          rules: keptRules === null ? rules : null,
          listener: (kind, message, detail) => {
            events.emit(id, kind, message, detail);
            if (this.#c.review.stillReviewing(id) === null && agent.kill(reviewSession)) {
              events.emit(id, INFO, '리뷰할 세션이 아니게 됨 — 뒤늦게 뜬 리뷰 세션 종료'); // 프로세스가 뜨기 전에 온 중단·끝맺음
            }
          },
        });
      } catch (e) {
        if (this.#c.review.stillReviewing(id) === null) {
          return null; // 중단·GitHub 쪽 끝맺음·남의 커밋이 리뷰 세션을 끝냈다
        }
        if (e instanceof UsageLimitError) {
          notifier.notifyLimit(e);
          events.emit(id, ERROR, `${e.message} — CI 확인으로 되돌립니다(한도가 풀리면 다시 리뷰)`, errorText(e));
          const cur = this.#c.review.stillReviewing(id);
          if (cur !== null) {
            cur.waitReason = null;
            this.#c.host.transition(cur, CI_WAIT); // CI 표시는 통과 그대로 둔다. 한도 동안에는 `#startNextIfIdle` 이 집지 않는다
          }
          return null;
        }
        events.emit(id, ERROR, `PR 리뷰 실패: ${abbreviate(messageOf(e), 300)}`, errorText(e));
        this.#c.review.reviewToWait(id, reasonReviewBroken(messageOf(e)));
        return null;
      } finally {
        this.#c.reviewSessions.delete(id);
      }
      events.emit(id, CLAUDE, doneLine(label, run.result, true), run.result.text);
      const main = run.passes.find((p) => p.engine !== 'rules') ?? null;
      const rulesPass: ReviewPass | null = run.passes.find((p) => p.engine === 'rules') ?? keptRules;
      last = [...(main === null ? [] : [main]), ...(rulesPass === null ? [] : [rulesPass])];
      if (main !== null && main.ran && main.findings !== null) {
        return this.#c.review.stillReviewing(id) === null ? null : last;
      }
      if (rulesPass !== null && rulesPass.ran && rulesPass.findings !== null) {
        keptRules = rulesPass;
      }
      if (attempt < REVIEW_ATTEMPTS) {
        events.emit(id, ERROR, `리뷰가 온전하지 않음(${abbreviate(main?.why ?? '결과 없음', 200)}) — 한 번 더 돌립니다`);
      }
    }
    return this.#c.review.stillReviewing(id) === null ? null : last;
  }

  /** PR 코멘트에 싣는 글에서 지울 이 PC 의 절대 경로: 작업트리·작업 디렉터리(각각 링크를 푼 표기도)·사용자 홈. */
  privateRoots(s: IssueSession, dir: string): string[] {
    const workDir = dirname(this.#c.d.git.repoDir(s.projectPath));
    return [...new Set([dir, realPathOr(dir), workDir, realPathOr(workDir), homedir()])];
  }
}
