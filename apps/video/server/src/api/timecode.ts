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
  const { hours, minutes, seconds } = parts(sec);
  return hours > 0 ? `${hours}:${pad(minutes)}:${seconds}` : `${minutes}:${seconds}`;
}

/**
 * 초 -> 늘 `h:mm:ss`(`0:00:53`, `0:03:58.5`). 장면표 CSV 의 시작과 끝 칸에 쓴다: 스프레드시트는 `a:b` 를 시:분으로
 * 읽어 `0:53` 을 53분으로, 소수가 붙은 `0:26.5` 는 분:초로 읽어 한 열에 두 단위가 섞였다. 화면과 챕터는 `timecode`.
 */
export function clockTime(sec: number): string {
  const { hours, minutes, seconds } = parts(sec);
  return `${hours}:${pad(minutes)}:${seconds}`;
}

/** 0.1초로 반올림한 시, 분, 초 글(`05`, `12.5`). */
function parts(sec: number): { readonly hours: number; readonly minutes: number; readonly seconds: string } {
  const tenths = Number.isFinite(sec) ? Math.max(0, Math.round(sec * 10)) : 0;
  const whole = Math.floor(tenths / 10);
  const frac = tenths % 10;
  return {
    hours: Math.floor(whole / 3600),
    minutes: Math.floor((whole % 3600) / 60),
    seconds: `${pad(whole % 60)}${frac === 0 ? '' : `.${frac}`}`,
  };
}

/**
 * 차례로 이어지는 항목(구성, 장면)의 구간. 0초에서 시작해 앞 항목의 끝이 다음 항목의 시작이다.
 * 원래 초를 그대로 더하고, 반올림은 적을 때(`timecode`)만 한다. 항목마다 0.1초로 먼저 반올림하면 7.25초 장면 40개의
 * 마지막 끝이 4:52 가 되어 합계 4:50 과 어긋났다. 밀리초 정수로 더해 부동소수 찌꺼기(`0.30000000000000004`)도 없다.
 */
export function spans(items: readonly { readonly seconds: number }[]): Span[] {
  let ms = 0;
  return items.map((item) => {
    const start = ms / 1000;
    ms += millis(item.seconds);
    return { start, end: ms / 1000 };
  });
}

/** 초 -> 밀리초 정수(음수와 숫자가 아닌 값은 0). 초를 여럿 더할 때 이 값으로 더한다. */
export function millis(sec: number): number {
  return Number.isFinite(sec) ? Math.max(0, Math.round(sec * 1000)) : 0;
}

/** 구간을 `0:25~0:40` 꼴로. */
export function timeRange(span: Span): string {
  return `${timecode(span.start)}~${timecode(span.end)}`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}
