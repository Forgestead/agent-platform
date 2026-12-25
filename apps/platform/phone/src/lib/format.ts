export type Tone = 'run' | 'wait' | 'done' | 'fail' | 'muted';

/** ISO 글, 밀리초 가운데 어느 것이든 밀리초로. 없거나 읽지 못하면 null */
export function msOf(t: string | number | null | undefined): number | null {
  const n = typeof t === 'number' ? t : typeof t === 'string' ? Date.parse(t) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function ago(t: string | number | null | undefined, now: number = Date.now()): string {
  const at = msOf(t);
  if (at === null) {
    return '';
  }
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) {
    return '방금';
  }
  if (min < 60) {
    return `${min}분 전`;
  }
  if (min < 24 * 60) {
    return `${Math.floor(min / 60)}시간 전`;
  }
  return min < 7 * 24 * 60 ? `${Math.floor(min / 1440)}일 전` : new Date(at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

/** 앞으로 남은 시간. 지났으면 1분 후로 본다 */
export function until(at: string, now: number = Date.now()): string {
  const min = Math.max(1, Math.ceil((Date.parse(at) - now) / 60_000));
  if (min < 60) {
    return `${min}분 후`;
  }
  if (min < 1440) {
    return min % 60 === 0 ? `${min / 60}시간 후` : `${Math.floor(min / 60)}시간 ${min % 60}분 후`;
  }
  return `${Math.round(min / 1440)}일 후`;
}

export function clock(t: string | number | null | undefined): string {
  const at = msOf(t);
  return at === null ? '' : new Date(at).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
}

/** 12월 26일 (토) 오후 6:00 */
export function dateTime(ms: number): string {
  return new Date(ms).toLocaleString('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' });
}

/** 12345678 을 1,235만 처럼 */
export function count(n: number): string {
  return n >= 100_000_000
    ? `${(n / 100_000_000).toFixed(1)}억`
    : n >= 10_000
      ? `${Math.round(n / 10_000).toLocaleString('ko-KR')}만`
      : n.toLocaleString('ko-KR');
}

export function duration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return m === 0 ? `${s}초` : s === 0 ? `${m}분` : `${m}분 ${s}초`;
}

export function clip(text: string | null | undefined, max = 140): string {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** research, video 의 작업 상태 */
export const JOB_STATUS: Readonly<Record<string, { readonly label: string; readonly tone: Tone }>> = {
  QUEUED: { label: '대기 중', tone: 'run' },
  RUNNING: { label: '실행 중', tone: 'run' },
  DONE: { label: '완료', tone: 'done' },
  FAILED: { label: '실패', tone: 'fail' },
  ABORTED: { label: '중단됨', tone: 'muted' },
};
export const jobStatus = (s: string): { readonly label: string; readonly tone: Tone } => JOB_STATUS[s] ?? { label: s, tone: 'muted' };
export const isLive = (s: string): boolean => s === 'QUEUED' || s === 'RUNNING';
