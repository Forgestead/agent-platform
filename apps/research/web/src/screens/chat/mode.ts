import type { ChatMode } from '@api/research.ts';

/** 「실행」, 「웹」 단추의 설명(마우스를 올리면 보인다). */
export const MODE_HINTS: Readonly<Record<ChatMode, string>> = {
  RUN: '명령을 실행합니다(샌드박스: 쓰기는 프로젝트 폴더 안, 네트워크는 허용 도메인만). 웹 검색은 없습니다.',
  WEB: '웹 검색과 웹 읽기를 씁니다. 명령은 실행하지 않습니다.',
};

export const MODE_LABELS: Readonly<Record<ChatMode, string>> = { RUN: '실행', WEB: '웹' };

/**
 * 대화 입력의 모드: 이 프로젝트에서 마지막에 고른 것(저장소 값), 없거나 모르는 값이면 「실행」. 이 PC 에서 「실행」을 쓸 수
 * 없으면(Windows) 늘 「웹」.
 */
export function chatModeOf(saved: string | null, runBlocked: boolean): ChatMode {
  if (runBlocked) {
    return 'WEB';
  }
  return saved === 'WEB' ? 'WEB' : 'RUN';
}
