/**
 * 타임코드(영상 안의 시각) — 서버(장면표 내보내기)와 화면(장면 카드, 대본 표, 챕터)이 같은 규칙으로 쓴다.
 * 이 폴더 규칙대로 아무것도 가져오지 않는다. 기록에는 초만 있고, 시작과 끝 시각은 여기서 초를 차례로 더해 만든다.
 */

/** 영상 안의 한 구간(초). */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * 초 -> `m:ss`(1시간부터 `h:mm:ss`). 0.1초까지 적고(`0:12.5`), 음수와 숫자가 아닌 값은 0 으로 본다.
 * 분은 앞에 0 을 채우지 않는다(`0:05`, `10:00`) — 유튜브 설명란의 챕터 표기와 같다.
 */
export function timecode(sec: number): string {
  const tenths = Number.isFinite(sec) ? Math.max(0, Math.round(sec * 10)) : 0;
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = `${pad(whole % 60)}${frac === 0 ? '' : `.${frac}`}`;
  return hours > 0 ? `${hours}:${pad(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

/**
 * 차례로 이어지는 항목(구성, 장면)의 구간. 0초에서 시작해 앞 항목의 끝이 다음 항목의 시작이다.
 * 0.1초 단위 정수로 더해 누적 합에 부동소수 찌꺼기(`0.30000000000000004`)가 남지 않는다.
 */
export function spans(items: readonly { readonly seconds: number }[]): Span[] {
  let tenths = 0;
  return items.map((item) => {
    const start = tenths / 10;
    tenths += Number.isFinite(item.seconds) ? Math.max(0, Math.round(item.seconds * 10)) : 0;
    return { start, end: tenths / 10 };
  });
}

/** 구간을 `0:25~0:40` 꼴로. */
export function timeRange(span: Span): string {
  return `${timecode(span.start)}~${timecode(span.end)}`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
