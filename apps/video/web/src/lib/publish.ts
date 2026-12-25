import { type EpisodeYouTube, PRIVACY_LABELS } from '@api/lecture.ts';

/** 유튜브 공개 예약의 글과 시각 계산(순수 함수). 시각은 모두 이 PC 의 시간대로 보이고 받는다. */

/** 공개 범위 배지의 글. 예약했으면 비공개 대신 그렇게 적는다. */
export function privacyText(y: EpisodeYouTube): string {
  return y.publishAt === null ? PRIVACY_LABELS[y.privacy] : '공개 예약';
}

/** `12월 26일 (토) 오후 6:00`. 올해가 아니면 연도도 적는다. */
export function whenText(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const year = at.getFullYear() === new Date(now).getFullYear() ? {} : ({ year: 'numeric' } as const);
  return at.toLocaleString('ko-KR', { ...year, month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

/** `<input type="datetime-local">` 의 값. */
export function inputValue(ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** 예약 칸에 처음 채우는 시각: 내일 오후 6시. */
export function defaultPublishAt(now = Date.now()): number {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  return d.getTime();
}
