import type { UsageLimitError } from '../agent/coding-agent.ts';
import type { Notifications } from '../notify/notifications.ts';
import type { Alerts } from '../ops/alerts.ts';

/**
 * 이슈 에이전트의 알림: 알림함에 남긴다. 사용량 한도 알림은 한도 창마다 한 번만.
 */

const PFX = '[이슈] ';

export interface IssueNotifierDeps {
  readonly notifications: Pick<Notifications, 'addIssue'>;
  readonly alerts: Alerts;
  readonly usage: { limitUntilText(): string | null };
}

export class IssueNotifier {
  readonly #deps: IssueNotifierDeps;
  /** 마지막으로 알린 한도의 리셋 시각(같은 한도 창에 한 번만). */
  #limitNotified: number | null = null;

  constructor(deps: IssueNotifierDeps) {
    this.#deps = deps;
  }

  /** 사용량 한도 알림(같은 리셋 시각에 대해 한 번만). 새 분석은 리셋까지 미뤄진다. */
  notifyLimit(e: UsageLimitError): void {
    if (e.until.getTime() === this.#limitNotified) {
      return;
    }
    this.#limitNotified = e.until.getTime();
    const until = this.#deps.usage.limitUntilText();
    this.send(
      `${PFX}⚠ Claude 사용량 한도에 도달했습니다 (초기화 ${until}). 그때까지 새 분석을 시작하지 않습니다. ` +
        '진행 중이던 수정은 변경을 보존한 채 리뷰 대기로 넘깁니다(초기화 후 「이어서 진행해 줘」라고 답변). 큐의 이슈는 초기화 후 자동으로 이어집니다.',
    );
    this.#deps.alerts.alert(`Claude 사용량 한도 (초기화 ${until})`, e);
  }

  /** 알림함에 남긴다(첫 줄이 제목이고 수준을 정한다 — `notify/notifications.ts` 의 `issueNotice`). */
  send(text: string): void {
    this.#deps.notifications.addIssue(text);
  }
}
