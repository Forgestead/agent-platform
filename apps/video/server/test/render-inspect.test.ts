import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { inspectEpisode, momentsOf } from '../src/render/inspect.ts';
import { labelProblems } from '../src/render/label-check.ts';
import { loudness, silences } from '../src/render/loudness.ts';
import { silentSpeech } from '../src/render/speech.ts';
import { findBrowser } from '../src/render/tools-locate.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';
import type { TextBox } from '../stage/data.ts';

const RATE = 48_000;
function tone(level: number, seconds: number, mute: readonly [number, number] = [0, 0]) {
  const left = Float32Array.from({ length: seconds * RATE }, (_, i) =>
    i / RATE >= mute[0] && i / RATE < mute[1] ? 0 : level * Math.sin((2 * Math.PI * 997 * i) / RATE),
  );
  return { left, right: left };
}

describe('소리 재기', () => {
  test('양쪽의 997Hz 는 그 크기(dBFS)와 같은 LUFS 다(BS.1770 의 기준 신호)', () => {
    expect(loudness(tone(0.1, 4), RATE)).toBeCloseTo(-20, 1);
    expect(loudness(tone(0, 2), RATE)).toBe(-Infinity);
  });

  test('정한 시간보다 긴 침묵만 찾는다', () => {
    const sound = tone(0.1, 6, [1, 4]);
    expect(silences(sound, RATE, 2)).toEqual([[1, 4]]);
    expect(silences(sound, RATE, 4)).toEqual([]);
    expect(silences(tone(0, 3), RATE, 2)).toEqual([[0, 3]]);
  });
});

describe('이름표 재기', () => {
  const box = (text: string, x0: number, y0: number, more: Partial<TextBox> = {}): TextBox => ({
    ...{ text, over: false, group: null, x0, y0, x1: x0 + 200, y1: y0 + 40 },
    ...more,
  });

  test('얹은 글이나 다른 이름이 가리면 겹침이다. 스치기만 한 것과 한 덩이의 이름과 설명은 아니다', () => {
    expect(labelProblems([box('GPU', 500, 850), box('100 ns', 520, 840, { over: true })]).overlaps).toEqual(['「GPU」과 「100 ns」']);
    expect(labelProblems([box('가', 500, 500), box('나', 560, 500)]).overlaps).toHaveLength(1);
    expect(labelProblems([box('가', 500, 500), box('나', 680, 500)]).overlaps).toEqual([]);
    expect(labelProblems([box('가', 500, 500, { group: 3 }), box('설명', 500, 520, { group: 3 })]).overlaps).toEqual([]);
  });

  test('가장자리에 걸린 이름은 잘림이고, 거의 다 나간 이름은 치지 않는다', () => {
    expect(labelProblems([box('반쯤', -80, 500), box('밖', -190, 500), box('안', 600, 500)]).cuts).toEqual(['「반쯤」']);
  });
});

test('3D 는 박자마다 두 번, 평면은 한 번 찍고, 넘어가는 장면 끝은 피한다', () => {
  expect(momentsOf({ start: 10, end: 20, speech: 9 }, true, 30)).toEqual([13.5, 18.5]);
  expect(momentsOf({ start: 10, end: 12, speech: 1 }, false, 12)).toEqual([11.55]);
});

const browserPath = findBrowser(null);

/** 실제 브라우저로 찍는다. 브라우저가 없는 PC(CI 러너 등)에서는 건너뛴다. */
test.skipIf(browserPath === null)(
  '고른 장면만 박자마다 찍고, 앞 검증의 정지 화면은 지운다',
  async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'va-inspect-'));
    const say = '가'.repeat(14);
    const item = (label: string) => ({ label, shape: 'box', tone: 'blue', value: 1 });
    const visual = parseEpisodeVisual({
      title: '시험',
      scenes: [
        { id: 'flat', heading: '평면', elements: [{ id: 'a', kind: 'box', at: [2, 2], size: [3, 1.5], label: '상자' }], beats: [{ say }] },
        {
          id: 'deep',
          heading: '입체',
          elements: [],
          world: { kind: 'nodes', layout: 'row', items: [item('하나'), item('둘')] },
          beats: [{ say, shot: 'wide' }],
        },
      ],
    });
    try {
      const options = {
        visual,
        cover: { title: '시험', series: null, part: null },
        speech: silentSpeech(7),
        outDir,
        browserPath: browserPath!,
        signal: new AbortController().signal,
      };
      const out = await inspectEpisode({ ...options, scenes: new Set(['deep']) });
      expect(out.stills.map((s) => s.file)).toEqual(['review/02-1-1.jpg', 'review/02-1-2.jpg']);
      expect(out.stills.every((s) => existsSync(join(outDir, s.file)))).toBe(true);
      expect(out.findings).toEqual([]);
      const none = await inspectEpisode({ ...options, scenes: new Set() });
      expect(none.stills).toEqual([]);
      expect(existsSync(join(outDir, 'review/02-1-1.jpg'))).toBe(false);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  },
  90_000,
);
