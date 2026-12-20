import type { Scene } from '@api/stage-data.ts';
import { describe, expect, test } from 'bun:test';

import { parseChecked, prepGroups, prepText, refText } from '../src/lib/prep.ts';
import { DEFAULT_PREFS, elapsedAt, parsePrefs, prompterAt, sectionDurations, stepFont, stepSpeed } from '../src/lib/prompter.ts';

describe('프롬프터', () => {
  test('구성마다 읽는 초: 공백 뺀 글자 / (초당 글자 x 배속)', () => {
    expect(sectionDurations(['가나다라마바사', '가 나 다', ''], 7, 1)).toEqual([1, 3 / 7, 0]);
    expect(sectionDurations(['가나다라마바사'], 7, 2)).toEqual([0.5]);
  });

  test('흐른 시간 -> 지금 구성과 비율, 글 없는 구성은 건너뛴다', () => {
    const d = [2, 0, 4];
    expect(prompterAt(d, 0)).toEqual({ index: 0, fraction: 0, done: false });
    expect(prompterAt(d, 1)).toEqual({ index: 0, fraction: 0.5, done: false });
    expect(prompterAt(d, 2)).toEqual({ index: 2, fraction: 0, done: false });
    expect(prompterAt(d, 5)).toEqual({ index: 2, fraction: 0.75, done: false });
    expect(prompterAt(d, 6)).toEqual({ index: 2, fraction: 1, done: true });
    expect(prompterAt([], 3)).toEqual({ index: 0, fraction: 1, done: true });
  });

  test('손으로 옮긴 자리 -> 흐른 시간(거꾸로)', () => {
    const d = [2, 0, 4];
    expect(elapsedAt(d, 2, 0.5)).toBe(4);
    expect(elapsedAt(d, 0, 2)).toBe(2);
    for (const t of [0, 1.5, 3, 5.9]) {
      const p = prompterAt(d, t);
      expect(elapsedAt(d, p.index, p.fraction)).toBeCloseTo(t);
    }
  });

  test('설정 읽기: 깨진 값은 기본, 범위 밖은 끝값', () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{깨짐')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"speed":9,"font":3,"mirror":true}')).toEqual({ speed: 2, font: 24, mirror: true });
    expect(parsePrefs('{"speed":"1.5","mirror":"yes"}')).toEqual(DEFAULT_PREFS);
  });

  test('배속과 글자 크기는 한 칸씩, 끝에서 멈춘다', () => {
    expect(stepSpeed(1, 1)).toBe(1.1);
    expect(stepSpeed(0.5, -1)).toBe(0.5);
    expect(stepSpeed(1.9, 1)).toBe(2);
    expect(stepSpeed(2, 1)).toBe(2);
    expect(stepFont(40, 1)).toBe(44);
    expect(stepFont(72, 1)).toBe(72);
  });
});

describe('준비 목록', () => {
  const scene = (no: number, shot: Scene['shot'], seconds: number, extra: Partial<Scene> = {}): Scene => ({
    no,
    seconds,
    visual: `장면 ${no} 화면`,
    narration: '',
    sources: [],
    shot,
    note: '',
    sectionId: null,
    ...extra,
  });
  const names = new Map([
    [1, 'a.pdf'],
    [2, 'deck.pptx'],
  ]);

  test('종류 차례로 묶고, 묶음 안은 장면 번호 차례, 빈 종류는 뺀다', () => {
    const groups = prepGroups([scene(1, 'SCREEN', 10), scene(2, 'SHOOT', 5), scene(3, 'SCREEN', 20)]);
    expect(groups.map((g) => [g.shot, g.items.map((i) => i.no)])).toEqual([
      ['SHOOT', [2]],
      ['SCREEN', [1, 3]],
    ]);
    expect(groups[1]!.items[1]!.time).toBe('0:15~0:35');
  });

  test('자료 자리 글', () => {
    expect(refText({ assetId: 1, page: 3 }, names)).toBe('a.pdf p.3');
    expect(refText({ assetId: 2, page: 2 }, names)).toBe('deck.pptx 슬라이드 2');
    expect(refText({ assetId: 1, page: null }, names)).toBe('a.pdf');
    expect(refText({ assetId: 9, page: 1 }, names)).toBe('자료 #9');
  });

  test('체크 목록 글: 체크한 장면은 [x], 자료와 메모를 붙인다', () => {
    const groups = prepGroups([
      scene(1, 'MATERIAL', 10, { sources: [{ assetId: 1, page: 2 }], note: '확대', visual: '표\n크게' }),
      scene(2, 'SHOOT', 5),
    ]);
    expect(prepText(groups, new Set([1]), names)).toBe(
      [
        '## 촬영 (1)',
        '- [ ] 장면 2 (0:10~0:15) 장면 2 화면',
        '',
        '## 자료 화면 (1)',
        '- [x] 장면 1 (0:00~0:10) 표 크게 / 자료: a.pdf p.2 / 메모: 확대',
      ].join('\n'),
    );
  });

  test('저장한 체크 읽기: 정수만, 깨졌으면 빈 것', () => {
    expect([...parseChecked('[1,2,"3",4.5]')]).toEqual([1, 2]);
    expect(parseChecked('{').size).toBe(0);
    expect(parseChecked(null).size).toBe(0);
  });
});
