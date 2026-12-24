import { type ScheduleStep, STEP_IDS, type StepId } from '../api/submission.ts';

/** 마감에서 거꾸로 놓는 일정(순수 계산). 날짜는 `2027-03-01` 꼴이고 이 PC 의 날짜로 센다. */

/** 마감 며칠 전까지 끝내야 하는가. 남은 기간이 이보다 짧으면 같은 비율로 줄인다. */
const BEFORE: Readonly<Record<StepId, number>> = { claims: 28, draft: 21, trace: 14, review: 10, freeze: 5, form: 3, submit: 1 };
const DAY = 86_400_000;

export const dayOf = (at: Date): string =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const daysBetween = (from: string, to: string): number => Math.round((utc(to) - utc(from)) / DAY);
export const addDays = (day: string, n: number): string => new Date(utc(day) + n * DAY).toISOString().slice(0, 10);

export function isDay(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(utc(text)) && addDays(text, 0) === text;
}

/** `start` 는 투고처를 정한 날, 수정 요청을 받았으면 그 결과를 받은 날. */
export function schedule(input: {
  readonly deadline: string;
  readonly start: string;
  readonly today: string;
  readonly done: ReadonlySet<StepId>;
}): ScheduleStep[] {
  const room = Math.max(0, daysBetween(input.start, input.deadline));
  const rate = Math.min(1, room / BEFORE.claims);
  return STEP_IDS.map((id) => {
    const by = addDays(input.deadline, -Math.min(room, Math.ceil(BEFORE[id] * rate)));
    const done = input.done.has(id);
    return { id, by, done, late: !done && by < input.today };
  });
}

/** 마감을 알릴 때: 며칠 전인가. */
export const NOTICE_DAYS = [14, 7, 3, 1, 0] as const;

/** 지금 보일 마감 알림. 지나간 알림은 다시 보이지 않고, 마감이 지나면 없다. */
export function dueNotice(deadline: string, today: string): number | null {
  const left = daysBetween(today, deadline);
  return left < 0 ? null : (NOTICE_DAYS.findLast((d) => left <= d) ?? null);
}
