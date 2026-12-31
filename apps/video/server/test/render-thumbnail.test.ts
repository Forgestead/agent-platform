import { describe, expect, test } from 'bun:test';

import { thumbTextProblem } from '../src/api/publish-kit.ts';
import { thumbFontPx, thumbHtml, thumbnailPage } from '../src/render/thumbnail.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';

const VISUAL = parseEpisodeVisual({
  title: '시험',
  scenes: [
    { id: 'one', heading: '하나', elements: [], beats: [{ say: '첫 말' }] },
    { id: 'two', heading: '둘', elements: [], beats: [{ say: '둘째 말' }, { say: '셋째 말' }] },
  ],
});

describe('썸네일', () => {
  test('문구는 두 줄, 한 줄 10자까지다. 강조 표시는 세지 않는다', () => {
    expect(thumbTextProblem('전부\n**사라진다**')).toBeNull();
    expect(thumbTextProblem('**열자까지딱맞는문구다**')).toBeNull();
    expect(thumbTextProblem(' \n ')).toContain('입력');
    expect(thumbTextProblem('하나\n둘\n셋')).toContain('2줄');
    expect(thumbTextProblem('열한자라서안들어가는문구')).toContain('10자');
  });

  test('글자는 가장 긴 줄이 화면을 넘지 않게 줄이고, 문구의 태그는 글로 남긴다', () => {
    expect(thumbFontPx('전부\n**사라진다**')).toBe(300);
    expect(thumbFontPx('열자까지딱맞는문구다') * 10).toBeLessThanOrEqual(1920);
    const html = thumbHtml('<b>**둘**', 1, 2);
    expect(html).toContain('&lt;b&gt;<em>둘</em>');
  });

  test('고른 장면 하나만 그리고 고른 박자 안의 순간을 찍는다', () => {
    const { html, at } = thumbnailPage(VISUAL, { text: '문구', sceneId: 'two', beat: 2 });
    expect(html).toContain('data-scene="two"');
    expect(html).not.toContain('data-scene="one"');
    expect(at).toBeGreaterThan(thumbnailPage(VISUAL, { text: '문구', sceneId: 'two', beat: 1 }).at);
    expect(thumbnailPage(VISUAL, { text: '문구', sceneId: 'one', beat: 1 }, 'neon').html).toContain('--bg:#1b0b2e');
    expect(() => thumbnailPage(VISUAL, { text: '문구', sceneId: 'two', beat: 3 })).toThrow('바탕 장면');
  });
});
