import { describe, expect, test } from 'bun:test';

import type { Scene, ScenesData, ScriptData, ScriptSection } from '@api/stage-data.ts';

import { scenesFit, silentSeconds, slackSeconds } from '../src/lib/time-fit.ts';

function section(id: string, seconds: number, readingSec = seconds): ScriptSection {
  return { id, name: `구성 ${id}`, seconds, narration: '', onScreenText: '', readingSec, overflow: readingSec > seconds };
}

function script(...sections: ScriptSection[]): ScriptData {
  return {
    sections,
    totalSec: sections.reduce((sum, s) => sum + s.seconds, 0),
    readingTotalSec: sections.reduce((sum, s) => sum + s.readingSec, 0),
  };
}

function scenes(...list: readonly (readonly [string | null, number])[]): ScenesData {
  const all: Scene[] = list.map(([sectionId, seconds], i) => ({
    no: i + 1,
    seconds,
    visual: '',
    narration: '',
    sources: [],
    shot: 'SHOOT',
    note: '',
    sectionId,
  }));
  return { scenes: all, totalSec: all.reduce((sum, s) => sum + s.seconds, 0) };
}

describe('대본의 말 없는 시간과 여유', () => {
  test('말 없는 시간은 배정 합에서 읽는 시간 합을 뺀 값이다(0.1초까지)', () => {
    expect(silentSeconds({ totalSec: 180, readingTotalSec: 121.4 })).toBe(58.6);
    expect(silentSeconds({ totalSec: 60, readingTotalSec: 60 })).toBe(0);
  });

  test('읽는 시간이 더 길면 말 없는 시간은 0 이다', () => {
    expect(silentSeconds({ totalSec: 60, readingTotalSec: 75.3 })).toBe(0);
  });

  test('읽는 시간이 배정의 절반 아래인 구성만 여유를 적는다', () => {
    expect(slackSeconds({ seconds: 70, readingSec: 5.6 })).toBe(64.4);
    expect(slackSeconds({ seconds: 30, readingSec: 14.9 })).toBe(15.1);
    // 꼭 절반이면 여유가 아니다
    expect(slackSeconds({ seconds: 30, readingSec: 15 })).toBeNull();
    expect(slackSeconds({ seconds: 30, readingSec: 28 })).toBeNull();
    // 넘친 구성과 0초 구성
    expect(slackSeconds({ seconds: 30, readingSec: 41 })).toBeNull();
    expect(slackSeconds({ seconds: 0, readingSec: 0 })).toBeNull();
  });
});

describe('장면 초 합과 대본', () => {
  test('구성별로 장면 초를 더해 대본의 구성 초와 견준다', () => {
    const fit = scenesFit(scenes(['a', 7.5], ['a', 7.5], ['b', 20], ['b', 30]), script(section('a', 15), section('b', 45)));
    expect(fit.sections).toEqual([
      { id: 'a', name: '구성 a', scenes: 2, scriptSec: 15, sceneSec: 15, diffSec: 0, off: false },
      { id: 'b', name: '구성 b', scenes: 2, scriptSec: 45, sceneSec: 50, diffSec: 5, off: true },
    ]);
    expect(fit.total).toEqual({ scriptSec: 60, sceneSec: 65, diffSec: 5, off: false });
    expect(fit.unassigned).toEqual({ scenes: 0, seconds: 0 });
  });

  test('꼭 10% 다르면 주의가 아니고, 넘으면 주의다(길어도 짧아도)', () => {
    const base = script(section('a', 100));
    expect(scenesFit(scenes(['a', 110]), base).sections[0]!.off).toBe(false);
    expect(scenesFit(scenes(['a', 110.1]), base).sections[0]!.off).toBe(true);
    expect(scenesFit(scenes(['a', 90]), base).sections[0]!.off).toBe(false);
    expect(scenesFit(scenes(['a', 89.9]), base).sections[0]!.off).toBe(true);
    expect(scenesFit(scenes(['a', 89.9]), base).sections[0]!.diffSec).toBe(-10.1);
  });

  test('0.1초 장면을 여러 개 더해도 합에 찌꺼기가 없다', () => {
    const fit = scenesFit(scenes(['a', 0.1], ['a', 0.2], ['a', 0.4]), script(section('a', 0.7)));
    expect(fit.sections[0]).toMatchObject({ sceneSec: 0.7, diffSec: 0, off: false });
  });

  test('구성별 합도 원래 초를 더한 뒤에 반올림한다(7.25초 x 40 = 290초)', () => {
    const list = Array.from({ length: 40 }, () => ['a', 7.25] as const);
    const fit = scenesFit(scenes(...list, ['b', 0.25], ['b', 0.25]), script(section('a', 290), section('b', 0.5)));
    expect(fit.sections[0]).toMatchObject({ sceneSec: 290, diffSec: 0, off: false });
    expect(fit.sections[1]).toMatchObject({ sceneSec: 0.5, diffSec: 0, off: false });
  });

  test('장면이 하나도 없는 구성은 장면 합 0 으로 주의다', () => {
    const fit = scenesFit(scenes(['a', 15]), script(section('a', 15), section('b', 45)));
    expect(fit.sections[1]).toMatchObject({ id: 'b', scenes: 0, sceneSec: 0, diffSec: -45, off: true });
    expect(fit.total.off).toBe(true);
  });

  test('구성을 가리키지 않거나 대본에 없는 구성을 가리키는 장면은 따로 센다', () => {
    const fit = scenesFit(scenes(['a', 15], [null, 5], ['gone', 2.5]), script(section('a', 15)));
    expect(fit.sections).toHaveLength(1);
    expect(fit.unassigned).toEqual({ scenes: 2, seconds: 7.5 });
  });

  test('어느 장면도 구성을 가리키지 않으면 구성별로 견주지 않고 전체만 본다', () => {
    const fit = scenesFit(scenes([null, 30], [null, 20]), script(section('a', 15), section('b', 45)));
    expect(fit.sections).toEqual([]);
    expect(fit.unassigned).toEqual({ scenes: 2, seconds: 50 });
    expect(fit.total).toEqual({ scriptSec: 60, sceneSec: 50, diffSec: -10, off: true });
  });
});
