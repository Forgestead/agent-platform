import type { JobStatusName } from '@api/types.ts';

/** 초 -> `1분 30초`, `45초`, `2.5초`(서버의 단계 문서와 같은 표기). */
export function seconds(sec: number): string {
  const rounded = Math.round(sec * 10) / 10;
  if (rounded < 60) {
    return `${rounded}초`;
  }
  const m = Math.floor(rounded / 60);
  const s = Math.round((rounded - m * 60) * 10) / 10;
  return s === 0 ? `${m}분` : `${m}분 ${s}초`;
}

export function bytes(n: number | null): string {
  if (n === null) {
    return '';
  }
  if (n < 1024) {
    return `${n}B`;
  }
  if (n < 1024 * 1024) {
    return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)}KB`;
  }
  const mb = n / 1024 / 1024;
  return Number.isInteger(mb) ? `${mb}MB` : `${mb.toFixed(1)}MB`;
}

/** 지난 시간(`방금`, `3분 전`, `어제`…). 올해가 아니면 연도도 적는다. */
export function ago(ms: number, now = Date.now()): string {
  const diff = Math.max(0, now - ms) / 1000;
  if (diff < 45) {
    return '방금';
  }
  if (diff < 3600) {
    return `${Math.round(diff / 60)}분 전`;
  }
  if (diff < 86_400) {
    return `${Math.round(diff / 3600)}시간 전`;
  }
  if (diff < 172_800) {
    return '어제';
  }
  const year = new Date(ms).getFullYear() === new Date(now).getFullYear() ? {} : ({ year: 'numeric' } as const);
  return new Date(ms).toLocaleDateString('ko-KR', { ...year, month: 'long', day: 'numeric' });
}

/** 걸린 시간(`1분 12초`). */
export function elapsed(fromMs: number, toMs: number): string {
  const sec = Math.max(0, Math.round((toMs - fromMs) / 1000));
  return sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`;
}

export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export const JOB_STATUS_LABELS: Readonly<Record<JobStatusName, string>> = {
  QUEUED: '대기 중',
  RUNNING: '실행 중',
  DONE: '끝',
  FAILED: '실패',
  ABORTED: '중단',
};

export const JOB_STATUS_CLASS: Readonly<Record<JobStatusName, string>> = {
  QUEUED: 'wait',
  RUNNING: 'run',
  DONE: 'ok',
  FAILED: 'err',
  ABORTED: 'gray',
};

/** 토큰 수(`12.3K`). */
export function tokens(n: number): string {
  return n < 1000 ? String(n) : n < 1_000_000 ? `${(n / 1000).toFixed(1)}K` : `${(n / 1_000_000).toFixed(2)}M`;
}
