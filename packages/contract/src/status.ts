/**
 * 상태: 플랫폼이 지금 어떤지. 틀이 홈, 「도는 작업」, 알림함, 폰 알림을 이것으로 그린다.
 * 틀은 이슈나 논문이나 대본이 무엇인지 모른다. 플랫폼이 사람에게 보일 글까지 만들어 준다.
 */

export interface Status {
  readonly contract: number;
  readonly health: Health;
  /** 사람이 해야 다음으로 가는 것. 오래 기다린 것부터. */
  readonly turns: readonly Turn[];
  /** 도는 작업과 줄 선 작업. 도는 것부터. */
  readonly jobs: readonly Job[];
  /** 알림. 새것부터, 최근 {@link NOTICE_MAX}개까지. */
  readonly notices: readonly Notice[];
  /** Claude 구독 한도를 얼마나 썼는지. 계정 하나의 것이라 어느 플랫폼이 알려 줘도 같은 값이다. 모르는 플랫폼은 내지 않는다. */
  readonly usage?: Usage;
}

export interface Usage {
  /** 이 값을 받은 때(ISO 8601). 틀은 여러 플랫폼의 것 가운데 가장 새것을 쓴다. */
  readonly at: string;
  readonly windows: readonly UsageWindow[];
}

export interface UsageWindow {
  readonly id: '5h' | '7d';
  /** 쓴 비율(0~100) */
  readonly percent: number;
  /** 다시 차는 때(ISO 8601). 모르면 null. */
  readonly resetsAt: string | null;
}

export interface Health {
  /** `limited`: Claude 사용량 한도로 쉬는 중. `error`: 켜져 있지만 일을 못 한다(까닭은 `message`). */
  readonly state: 'ok' | 'limited' | 'error';
  readonly message: string | null;
}

interface Item {
  /** 플랫폼 안에서 겹치지 않고, 같은 일이면 늘 같은 글. 틀이 새것인지 가르는 데 쓴다. */
  readonly id: string;
  readonly title: string;
  /** 누르면 여는 화면(플랫폼 안의 경로, `/` 로 시작) */
  readonly href: string;
  /** ISO 8601 */
  readonly at: string;
}

export interface Turn extends Item {
  /** 할 일(`설계 확인`, `대본 승인`). 폰 알림에는 `title` 뒤에 붙는다(`확인 필요: 로그인 고치기 (설계 확인)`). */
  readonly ask: string;
  /** 어디의 일인지(프로젝트, 저장소 이름). 없으면 null. */
  readonly place: string | null;
}

export interface Job extends Item {
  readonly state: 'running' | 'queued';
  readonly place: string | null;
}

export interface Notice extends Item {
  readonly level: 'ok' | 'info' | 'warn' | 'error';
  /**
   * 폰으로 보낼 알림의 갈래(`끝난 이슈`). 폰에는 `title` 이 가므로 제목만 읽어도 무엇이 어떻게 됐는지 알 수 있게 적는다.
   * null 이면 폰으로 보내지 않는다.
   */
  readonly push: string | null;
  /** 폰 알림의 종류. 사람은 폰에서 종류마다 끌 수 있다. 없으면(이 칸이 생기기 전의 플랫폼) 틀이 `level` 로 가른다. */
  readonly pushKind?: PushKind;
}

/** 확인할 일, 끝난 작업(실패도), 오류와 안내 */
export type PushKind = 'confirm' | 'done' | 'note';

export const NOTICE_MAX = 60;
