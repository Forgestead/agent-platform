import { CHARS_PER_SECOND, countChars } from '../api/reading.ts';
import type { ScriptData, ScriptSection } from '../api/stage-data.ts';

/**
 * 대본 읽는 시간(설계 6.4). 한국어 내레이션은 프로젝트의 말하기 속도(기본 초당 7자)로 읽는다고 본다.
 * 셈: 공백(띄어쓰기·줄바꿈·탭)은 빼고, 문장부호는 센다. 이모지 같은 서로게이트 쌍은 한 글자다. 결과는 0.1초 단위로 반올림한다.
 * 구성에 배정한 초보다 길면 넘침(`overflow`)이다.
 */
export { CHARS_PER_SECOND, countChars };

/** 내레이션 읽는 시간(초, 0.1초 반올림). `charsPerSec` 는 프로젝트의 말하기 속도(비우면 초당 7자). */
export function readingSeconds(text: string, charsPerSec: number = CHARS_PER_SECOND): number {
  return round1(countChars(text) / charsPerSec);
}

export type ScriptSectionInput = Omit<ScriptSection, 'readingSec' | 'overflow'>;

/**
 * 구성마다 읽는 시간과 넘침, 합계를 붙이고 잰 말하기 속도를 찍는다. 이미 잰 판(`ScriptSection`)을 넘기면 계산한 칸은
 * 버리고 새 속도로 다시 잰다(말하기 속도를 바꿨을 때).
 */
export function timeScript(sections: readonly ScriptSectionInput[], charsPerSec: number = CHARS_PER_SECOND): ScriptData {
  const timed = sections.map(({ id, name, seconds, narration, onScreenText }) => {
    const s = { id, name, seconds, narration, onScreenText };
    const readingSec = readingSeconds(s.narration, charsPerSec);
    return { ...s, readingSec, overflow: readingSec > s.seconds };
  });
  return {
    sections: timed,
    totalSec: round1(timed.reduce((sum, s) => sum + s.seconds, 0)),
    readingTotalSec: round1(timed.reduce((sum, s) => sum + s.readingSec, 0)),
    charsPerSec,
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
