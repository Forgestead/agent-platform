import type { PaperWatchView } from '@api/views.ts';

/** 요일 단추(저장 키와 글자). */
export const WEEK: readonly (readonly [string, string])[] = [
  ['MON', '월'],
  ['TUE', '화'],
  ['WED', '수'],
  ['THU', '목'],
  ['FRI', '금'],
  ['SAT', '토'],
  ['SUN', '일'],
];

/** 「매일 09:00」, 「월, 목 09:00」. */
export function scheduleText(w: Pick<PaperWatchView, 'days' | 'runAt'>): string {
  const days = WEEK.filter(([k]) => w.days.includes(k)).map(([, label]) => label);
  return `${days.length === 0 || days.length === WEEK.length ? '매일' : days.join(', ')} ${w.runAt}`;
}

/** 지난번 결과 한마디. 실행한 적이 없으면 null. */
export function lastText(w: Pick<PaperWatchView, 'lastRunAt' | 'lastStatus' | 'lastFound'>): string | null {
  if (w.lastRunAt === null) {
    return null;
  }
  switch (w.lastStatus) {
    case 'QUEUED':
      return '대기 중';
    case 'RUNNING':
      return '검색하는 중';
    case 'FAILED':
      return '실패';
    case 'ABORTED':
      return '중단됨';
    default:
      return w.lastFound === 0 ? '새 논문 없음' : `새 후보 ${w.lastFound}편`;
  }
}
