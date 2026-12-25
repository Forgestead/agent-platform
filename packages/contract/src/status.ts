/**
 * 상태: 플랫폼이 지금 어떤지. 틀이 홈, 「도는 작업」, 알림함, 폰 알림을 이것으로 그린다.
 * 틀은 이슈나 논문이나 대본이 무엇인지 모른다. 플랫폼이 사람에게 보일 글까지 만들어 준다.
 */

export interface Status {
  readonly contract: number;
  readonly health: Health;
  /** 사람이 해야 다음으로 가는 것. 오래 기다린 것부터. */
  readonly turns: readonly Turn[];
  /** 끝나지 않은 프로젝트(연구, 저장소, 영상). 최근에 움직인 것부터. 이 칸이 생기기 전의 플랫폼은 내지 않는다. */
  readonly projects?: readonly Project[];
  /** 도는 작업과 줄 선 작업. 도는 것부터. */
  readonly jobs: readonly Job[];
  /** 알림. 새것부터, 최근 {@link NOTICE_MAX}개까지. */
  readonly notices: readonly Notice[];
  /** Claude 구독 한도를 얼마나 썼는지. 계정 하나의 것이라 어느 플랫폼이 알려 줘도 같은 값이다. 모르는 플랫폼은 내지 않는다. */
  readonly usage?: Usage;
  /**
   * 틀의 배분(`<알림 폴더>/pace.json`, core `auto/pace.ts`) 때문에 새 자동 작업을 시작하지 않는 이유. 막히지 않았으면 null.
   * 배분을 따르지 않는 옛 플랫폼은 내지 않는다.
   */
  readonly hold?: Hold | null;
}

export interface Hold {
  readonly kind: 'paused' | 'usage' | 'order';
  readonly text: string;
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

/**
 * 시작부터 끝까지 이어 가는 일 하나. 무엇이 프로젝트이고 단계가 몇 개인지는 플랫폼이 정하고, 틀은 준 대로 그린다.
 * `at` 은 마지막으로 움직인 때다.
 */
export interface Project extends Item {
  /** 단계의 이름, 앞에서부터. 단계가 없는 것(작업 공간)은 빈 목록. */
  readonly steps: readonly string[];
  /** 지금 단계(`steps` 의 번호, 0부터). 단계가 없으면 null. */
  readonly step: number | null;
  /** 지금 하는 일이나 쉬는 이유. 없으면 null. */
  readonly now: string | null;
  readonly next: NextStep | null;
  /** 자동 진행. 그런 기능이 없는 프로젝트는 null. */
  readonly auto: 'on' | 'paused' | 'off' | null;
}

export interface NextStep {
  readonly text: string;
  /** 플랫폼 안의 경로, `/` 로 시작 */
  readonly href: string;
  /** 사람이 해야 한다. false 면 에이전트가 이어서 할 일이다. */
  readonly mine: boolean;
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
  /** false: Claude 를 쓰지 않는 일(실험 실행, 영상 생성, 업로드). 이런 일이 도는 동안에는 다음 순서의 플랫폼이 기다리지 않는다. */
  readonly claude?: boolean;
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
/** 단계는 이보다 많지 않게(홈의 한 줄에 들어간다) */
export const STEP_MAX = 12;
