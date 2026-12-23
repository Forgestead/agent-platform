import type { Notifications } from '../notify/notifications.ts';

/**
 * 오류 알림. 기능 코드는 이 모양만 안다.
 * 전달에 실패해도 예외를 던지지 않는다.
 */
export interface Alerts {
  alert(context: string, error: unknown): void;
}

export interface AlertOptions {
  /** 오류 알림 사이의 최소 간격(같은 오류가 반복될 때 쏟아지지 않게). */
  readonly cooldownMs?: number;
  readonly now?: () => number;
}

const COOLDOWN_MS = 30 * 60 * 1000;

/** 오류를 알림함(시스템, err)에 남긴다. 쿨다운 안의 알림은 버린다. */
export class AlertService implements Alerts {
  readonly #notifications: Notifications;
  readonly #cooldownMs: number;
  readonly #now: () => number;
  #lastAlertMs: number | null = null;

  constructor(notifications: Notifications, options: AlertOptions = {}) {
    this.#notifications = notifications;
    this.#cooldownMs = options.cooldownMs ?? COOLDOWN_MS;
    this.#now = options.now ?? Date.now;
  }

  /** 기동이 끝났다: 알림함에 「Dev Agent 시작됨」. */
  ready(): void {
    this.#notifications.add('system', 'info', 'Dev Agent 시작됨', null, '/settings#s=system');
  }

  alert(context: string, error: unknown): void {
    const now = this.#now();
    if (this.#lastAlertMs !== null && now - this.#lastAlertMs < this.#cooldownMs) {
      return;
    }
    this.#lastAlertMs = now;
    this.#notifications.add('system', 'err', `오류: ${context}`, errorText(error), '/settings#s=system');
  }
}

/** `이름: 메시지`(Java 의 `String.valueOf(예외)` 와 같은 모양). */
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return `${error.name}: ${error.message}`;
  }
  return String(error);
}
