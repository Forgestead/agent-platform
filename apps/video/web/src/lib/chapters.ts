import { spans, timecode } from '@api/timecode.ts';

/**
 * 유튜브 설명란에 붙이는 챕터 글: 구성마다 `0:00 구성 이름` 한 줄. 시작 시각은 구성의 초를 차례로 더한 값이다
 * (대본에 배정한 초라 편집한 영상의 실제 시각과 다를 수 있다 — 붙인 뒤 맞춘다).
 *
 * 유튜브가 챕터로 보는 조건(유튜브 도움말 「동영상 챕터」): 첫 줄이 0:00, 시각이 오름차순으로 3개 이상,
 * 챕터 하나가 10초 이상. 조건에 안 맞아도 글은 만든다 — 화면이 복사 전에 알린다.
 */
export const CHAPTER_MIN_COUNT = 3;
export const CHAPTER_MIN_SEC = 10;

export interface Chapters {
  readonly lines: readonly string[];
  /** 줄바꿈으로 이은 글(끝에 줄바꿈 없음). */
  readonly text: string;
  /** 유튜브가 챕터로 보지 않을 수 있는 이유(없으면 빈 목록). */
  readonly warnings: readonly string[];
}

export function chapters(sections: readonly { readonly name: string; readonly seconds: number }[]): Chapters {
  const starts = spans(sections);
  const names = sections.map((s, i) => {
    const name = s.name.replace(/\s+/g, ' ').trim();
    return name === '' ? `구성 ${i + 1}` : name;
  });
  // 유튜브는 초 단위 시각만 읽는다: 0.1초는 버린다
  const lines = sections.map((_, i) => `${timecode(Math.floor(starts[i]!.start))} ${names[i]!}`);
  const warnings: string[] = [];
  if (sections.length < CHAPTER_MIN_COUNT) {
    warnings.push(`구성이 ${sections.length}개입니다(챕터는 ${CHAPTER_MIN_COUNT}개부터).`);
  }
  const short = sections.flatMap((s, i) => (s.seconds < CHAPTER_MIN_SEC ? [`${names[i]!}(${Math.round(s.seconds * 10) / 10}초)`] : []));
  if (short.length > 0) {
    warnings.push(`${CHAPTER_MIN_SEC}초보다 짧은 구성이 있습니다: ${short.join(', ')}.`);
  }
  return { lines, text: lines.join('\n'), warnings };
}
