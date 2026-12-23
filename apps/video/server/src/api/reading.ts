/**
 * 내레이션 글자 세기 — 서버의 대본 읽는 시간(`stage/reading-time.ts`)과 화면의 프롬프터가 함께 쓴다. 아무것도 가져오지 않는다.
 * 셈: 공백(띄어쓰기, 줄바꿈, 탭)은 빼고 문장부호는 센다. 이모지 같은 서로게이트 쌍은 한 글자다.
 */

/** 한국어 내레이션을 초당 몇 자로 읽는다고 보는가(기본). */
export const CHARS_PER_SECOND = 7;

export function countChars(text: string): number {
  return [...text.replace(/\s/g, '')].length;
}
