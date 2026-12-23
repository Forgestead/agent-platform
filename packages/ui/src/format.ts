/** 지난 때를 짧게(방금, 3분 전, 2시간 전, 어제, 12월 3일). */
export function ago(ms: number, now = Date.now()): string {
  const sec = Math.max(0, now - ms) / 1000;
  if (sec < 45) {
    return '방금';
  }
  if (sec < 3600) {
    return `${Math.max(1, Math.round(sec / 60))}분 전`;
  }
  if (sec < 86_400) {
    return `${Math.floor(sec / 3600)}시간 전`;
  }
  return sec < 172_800 ? '어제' : new Date(ms).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

/** 걸린 시간(12초, 3분 5초). */
export function duration(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  return sec < 60 ? `${sec}초` : `${Math.floor(sec / 60)}분 ${sec % 60}초`;
}
