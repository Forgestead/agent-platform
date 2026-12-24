/**
 * 요일과 시각으로 정한 예약(개발의 루틴, 연구의 새 논문 자동 검색). 시각은 **이 PC 의 시간대**로 읽는다. 개인 설치형이라 PC 의
 * 시계가 곧 사용자의 시계다. 실제로 돌리는 것은 `platform/schedule.ts` 의 `repeat` 로 1분마다 `isDue` 를 보는 쪽이 한다.
 */
export interface Timetable {
  readonly enabled: boolean;
  /** `HH:mm`. */
  readonly runAt: string;
  /** 쉼표 구분 요일 키. 매일이면 빈 글이나 null. */
  readonly days: string | null;
  readonly lastRunAt: Date | null;
  readonly updatedAt: Date | null;
}

/** 요일 키(저장 형식). 비우면 매일. */
export const DAYS: readonly string[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
/** `HH:mm`. */
export const RUN_AT = /^([01]\d|2[0-3]):[0-5]\d$/;

/** 요일 키 목록(적힌 순서, 겹침·모르는 값 제외). 비면 매일. */
export function dayList(days: string | null | undefined): string[] {
  const out: string[] = [];
  for (const d of (days ?? '').split(/[,\s]+/)) {
    const key = d.trim().toUpperCase();
    if (DAYS.includes(key) && !out.includes(key)) {
      out.push(key);
    }
  }
  return out;
}

/** 그 날의 요일 키(이 PC 의 시간대). */
export function dayKey(at: Date): string {
  return DAYS[(at.getDay() + 6) % 7]!;
}

/** `at` 이 든 날(이 PC 의 시간대)의 `HH:mm` 시각. `plusDays` 만큼 뒤의 날. */
function slotOf(at: Date, runAt: string, plusDays = 0): Date {
  const [h, m] = runAt.split(':').map(Number);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate() + plusDays, h, m, 0, 0);
}

function before(t: Date | null, slot: Date): boolean {
  return t === null || t.getTime() < slot.getTime();
}

/**
 * 실행할 때인가: 오늘이 대상 요일이고, 오늘의 예약 시각이 지났고, 그 시각 이후로 실행·수정된 적이 없을 때.
 * 놓친 실행(그 시각에 앱이 꺼져 있었음)은 같은 날 안에 켜지면 한 번 따라잡고, 날이 바뀌면 건너뛴다.
 * 수정 시각을 함께 보는 이유: 오후에 "09:00" 루틴을 새로 만들었을 때 곧바로 실행되지 않게.
 */
export function isDue(r: Timetable, now: Date): boolean {
  if (!r.enabled || !RUN_AT.test(r.runAt)) {
    return false;
  }
  const days = dayList(r.days);
  if (days.length > 0 && !days.includes(dayKey(now))) {
    return false;
  }
  const slot = slotOf(now, r.runAt);
  if (now.getTime() < slot.getTime()) {
    return false;
  }
  return before(r.lastRunAt, slot) && before(r.updatedAt, slot);
}

/** 다음 실행 시각(화면 표시용). 꺼져 있거나 시각이 잘못됐으면 null. */
export function nextRun(r: Timetable, now: Date): Date | null {
  if (!r.enabled || !RUN_AT.test(r.runAt)) {
    return null;
  }
  const days = dayList(r.days);
  for (let i = 0; i <= 7; i++) {
    const slot = slotOf(now, r.runAt, i);
    if ((days.length === 0 || days.includes(dayKey(slot))) && (slot.getTime() > now.getTime() || (i === 0 && isDue(r, now)))) {
      return slot;
    }
  }
  return null;
}
