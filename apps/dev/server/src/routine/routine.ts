import { InputError } from '@forgestead/agent-core/platform/input-error.ts';
import { dayList, DAYS, RUN_AT } from '@forgestead/agent-core/platform/timetable.ts';

import type { routine } from '../db/schema.ts';
import { EFFORTS, MODELS } from '../research/job.ts';

/**
 * 루틴(예약 질의): 정해 둔 요일·시각마다 같은 질문을 질의 워크플로우에 접수한다.
 * 예) 매주 월요일 09:00 "지난주 변경된 배치 잡 정리". 결과는 질의 탭에 쌓이고 알림함에 남는다.
 *
 * 시각은 **이 PC 의 시간대**로 읽는다(Java 판은 Asia/Seoul 고정이었다). 개인 설치형이라 PC 의 시계가 곧 사용자의 시계다.
 */
export type Routine = typeof routine.$inferSelect;

export const MAX_ROUTINES = 50;

/** 등록·수정 값(화면의 폼). */
export interface RoutineInput {
  readonly name: string | null | undefined;
  readonly question: string | null | undefined;
  readonly projects: string | null | undefined;
  readonly runAt: string | null | undefined;
  readonly days?: string | null;
  readonly model?: string | null;
  readonly effort?: string | null;
  /** null 이면 질의 기본값. */
  readonly verify?: boolean | null;
  readonly enabled?: boolean;
}

/** 저장할 값(정리를 마친 것). */
export interface RoutineValues {
  readonly name: string;
  readonly question: string;
  readonly projects: string;
  readonly runAt: string;
  /** 쉼표 구분 요일 키. 매일이면 빈 글. */
  readonly days: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly verify: boolean | null;
  readonly enabled: boolean;
}

/** 쉼표 구분 대상 프로젝트(`group/repo[@branch]`). */
export function projectList(projects: string | null | undefined): string[] {
  return (projects ?? '')
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

function blankToNull(s: string | null | undefined): string | null {
  return s === null || s === undefined || s.trim() === '' ? null : s.trim();
}

/** 입력을 확인하고 저장 형식으로 정리한다. 맞지 않으면 {@link InputError}(글은 Java 판과 같다). */
export function normalize(input: RoutineInput): RoutineValues {
  const name = (input.name ?? '').trim();
  if (name === '' || name.length > 80) {
    throw new InputError('이름을 1~80자로 입력하세요.');
  }
  const question = input.question ?? '';
  if (question.trim() === '') {
    throw new InputError('질문을 입력하세요.');
  }
  if (question.length > 4000) {
    throw new InputError('질문은 4,000자 이하로 입력하세요.');
  }
  const projects = projectList(input.projects);
  if (projects.length === 0) {
    throw new InputError('대상 프로젝트를 하나 이상 선택하세요.');
  }
  const runAt = (input.runAt ?? '').trim();
  if (!RUN_AT.test(runAt)) {
    throw new InputError('실행 시각은 HH:mm 형식(예: 09:00)으로 입력하세요.');
  }
  const model = blankToNull(input.model);
  if (model !== null && !MODELS.includes(model)) {
    throw new InputError(`모델은 [${MODELS.join(', ')}] 중 하나여야 합니다.`);
  }
  const effort = blankToNull(input.effort);
  if (effort !== null && !EFFORTS.includes(effort)) {
    throw new InputError(`노력은 [${EFFORTS.join(', ')}] 중 하나여야 합니다.`);
  }
  const days = dayList(input.days);
  return {
    name,
    question: question.trim(),
    projects: projects.join(','),
    runAt,
    days: days.length === 0 || days.length === DAYS.length ? '' : days.join(','), // 7일 모두는 매일과 같다
    model,
    effort,
    verify: input.verify ?? null,
    enabled: input.enabled ?? true,
  };
}
