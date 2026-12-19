/** 화면에 보이는 글 만들기(시각, 걸린 시간, 크기, 숫자). 모두 순수 함수다(시험: test/format.test.ts). */

const pad2 = (n: number) => String(n).padStart(2, '0');

/** 실험 번호 3자리(`001`). */
export function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

/** 방금, N분 전, N시간 전, 어제, N일 전, 그보다 오래면 짧은 날짜. */
export function ago(t: number | null | undefined, now: number = Date.now()): string {
  if (t === null || t === undefined || !Number.isFinite(t)) {
    return '';
  }
  const s = Math.max(0, (now - t) / 1000);
  if (s < 45) {
    return '방금';
  }
  if (s < 3600) {
    return `${Math.max(1, Math.round(s / 60))}분 전`;
  }
  if (s < 86400) {
    return `${Math.floor(s / 3600)}시간 전`;
  }
  const days = Math.floor(s / 86400);
  if (days === 1) {
    return '어제';
  }
  if (days < 7) {
    return `${days}일 전`;
  }
  return shortDate(t, now);
}

/** 짧은 날짜: 올해면 `12월 3일`, 아니면 `2025. 12. 3.`. `withTime` 이면 뒤에 `14:05`. */
export function shortDate(t: number, now: number = Date.now(), withTime = false): string {
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  const day = sameYear ? `${d.getMonth() + 1}월 ${d.getDate()}일` : `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  return withTime ? `${day} ${clock(t)}` : day;
}

/** `14:05` */
export function clock(t: number): string {
  const d = new Date(t);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** `14:05:09`(활동 기록 줄) */
export function clockSec(t: number): string {
  const d = new Date(t);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** 마우스를 올렸을 때 보이는 전체 시각: `2026. 12. 13. 14:05:09` */
export function fullTime(t: number | null | undefined): string {
  if (t === null || t === undefined) {
    return '';
  }
  const d = new Date(t);
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}. ${clockSec(t)}`;
}

/** 걸린 시간: `1초 미만`, `45초`, `1분 20초`, `3분`, `1시간 5분`. 음수나 없음은 빈 글. */
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return '';
  }
  if (ms < 1000) {
    return '1초 미만';
  }
  const total = Math.round(ms / 1000);
  if (total < 60) {
    return `${total}초`;
  }
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  }
  return s > 0 ? `${m}분 ${s}초` : `${m}분`;
}

/** 시작과 끝 사이(끝이 없으면 지금까지). 시작이 없으면 빈 글. */
export function span(start: number | null, end: number | null, now: number = Date.now()): string {
  return start === null ? '' : duration((end ?? now) - start);
}

/** 파일 크기: `812 B`, `12.3 KB`, `4.1 MB`, `1.2 GB` */
export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/**
 * 지표 값: 큰 수는 천 단위 쉼표, 작은 수는 유효 숫자 4자리 안팎(끝의 0 은 뺀다). 1e-3 보다 작은 값(학습률, 작은 손실)은
 * 소수 4자리로 자르면 0 이 되므로 유효 숫자 3자리로 적는다(1e-6 보다 작으면 `1e-7` 꼴).
 */
export function metricValue(v: number): string {
  if (!Number.isFinite(v)) {
    return String(v);
  }
  const abs = Math.abs(v);
  if (abs >= 1000) {
    return v.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  }
  if (Number.isInteger(v)) {
    return String(v);
  }
  if (abs < 0.001) {
    return String(Number(v.toPrecision(3)));
  }
  const digits = abs >= 100 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 3 : 4;
  return String(Number(v.toFixed(digits)));
}

/** 문장 안 괄호에 넣을 이유: 끝 마침표를 떼고 괄호로 감싼다(빈 글이면 빈 글). `…했습니다(이유).` 꼴로 쓴다. */
export function inParens(text: string): string {
  const t = text
    .trim()
    .replace(/[.。]+$/, '')
    .trim();
  return t === '' ? '' : `(${t})`;
}

/** 작업 제목에서 앞의 종류 라벨(`논문 분석: `)을 뗀다(종류는 따로 칩으로 보인다). */
export function stripKind(title: string, label: string): string {
  const prefix = `${label}: `;
  return title.startsWith(prefix) ? title.slice(prefix.length) : title;
}

/** 저자 목록을 짧게: `김철수, 이영희 외 3명` */
export function authorsText(authors: readonly string[], max = 2): string {
  if (authors.length === 0) {
    return '';
  }
  const head = authors.slice(0, max).join(', ');
  return authors.length > max ? `${head} 외 ${authors.length - max}명` : head;
}

/** 절대 경로처럼 보이는가(`/…`, `~/…`, `C:\…`, `\\서버\…`). */
export function looksAbsolute(path: string): boolean {
  const p = path.trim();
  return p.startsWith('/') || p === '~' || p.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

/** 도메인 이름 모양인가(서버와 같은 규칙: `pypi.org`, 하위 도메인 전부는 `*.example.com`). 대소문자는 가리지 않는다. */
export function looksDomain(s: string): boolean {
  return /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s.trim().toLowerCase());
}

/** 주소의 호스트(포트 포함, 소문자). 주소 꼴이 아니면 null. 후보 카드가 「추가」 때 서버가 받아 올 곳을 보인다. */
export function urlHost(url: string): string | null {
  try {
    const host = new URL(url).host;
    return host === '' ? null : host.toLowerCase();
  } catch {
    return null;
  }
}
