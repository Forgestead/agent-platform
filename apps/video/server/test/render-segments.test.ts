import { describe, expect, test } from 'bun:test';

import { segmentsOf } from '../src/render/segments.ts';
import { FPS } from '../src/render/theme.ts';
import { buildTimeline } from '../src/render/timeline.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';

const cover = { title: '제목', series: '과목', part: '1편' };
const scene = (id: string, label = id) => ({
  id,
  heading: `장면 ${id}`,
  elements: [{ id: 'x', kind: 'box', at: [2, 2], size: [3, 1], label }],
  beats: [{ say: '말', show: ['x'] }],
});
const episode = (...scenes: ReturnType<typeof scene>[]) => parseEpisodeVisual({ title: '시험', scenes });
const base = episode(scene('a'), scene('b'), scene('c'), scene('d'));
const seconds = [[1.013], [2.207], [0.71], [1.5]];

/** 앞 영상에 없던 조각의 장면 id. */
function changed(visual: typeof base, durations = seconds, over = cover): (string | null)[] {
  const before = new Set(segmentsOf(base, seconds, cover).map((s) => s.key));
  return segmentsOf(visual, durations, over)
    .filter((s) => !before.has(s.key))
    .map((s) => s.sceneId);
}

describe('장면 조각', () => {
  test('조각의 프레임을 이으면 영상 전체와 같다(어떤 음성 길이여도)', () => {
    const segments = segmentsOf(base, seconds, cover);
    expect(segments.map((s) => s.sceneId)).toEqual([null, 'a', 'b', 'c', 'd']);
    const timeline = buildTimeline(base, seconds);
    let at = 0;
    segments.forEach((s, i) => {
      expect(at / FPS).toBeCloseTo(i === 0 ? 0 : timeline.scenes[i - 1]!.start, 9);
      expect(s.capture[0]).toBe(true);
      at += s.capture.length;
    });
    expect(at / FPS).toBeCloseTo(timeline.total, 9);
  });

  test('한 장면을 고치면 그 장면과, 그 위로 겹쳐 나타나는 바로 뒤 장면만 새로 찍는다', () => {
    expect(changed(base)).toEqual([]);
    expect(changed(episode(scene('a'), scene('b', '바꿈'), scene('c'), scene('d')))).toEqual(['b', 'c']);
    expect(changed(base, [[1.013], [2.207], [0.71], [3]])).toEqual(['d']);
  });

  test('장면을 빼도 자리만 옮긴 장면은 다시 쓴다', () => {
    expect(changed(episode(scene('a'), scene('c'), scene('d')), [seconds[0]!, seconds[2]!, seconds[3]!])).toEqual(['c']);
  });

  test('제목을 바꾸면 제목 화면과 첫 장면만 새로 찍는다', () => {
    expect(changed(base, seconds, { ...cover, title: '새 제목' })).toEqual([null, 'a']);
  });
});
