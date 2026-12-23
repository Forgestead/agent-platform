import { describe, expect, test } from 'bun:test';

import { readTemplate } from '../src/product/template.ts';
import { contrast, readTokenBlocks, tokenDiffs } from '../src/product/tokens.ts';

const SURFACES = ['--bg', '--bg2', '--surface', '--surface2', '--raised'];
/** 작은 글자에 쓰는 색. 모든 면에서 WCAG AA(4.5:1) 이상이어야 한다. */
const TEXT_COLORS = ['--text', '--text2', '--muted', '--ok'];

describe('화면 토큰 틀', () => {
  const blocks = readTokenBlocks(readTemplate('tokens.css'));

  test('두 블록을 읽는다', () => {
    expect(blocks.dark.get('--muted')).toBe('#868ea4');
    expect(blocks.light.get('--muted')).toBe('#646c80');
    expect(blocks.dark.get('--font')).toContain('Pretendard');
  });

  for (const [theme, vars] of [
    ['어두운', blocks.dark],
    ['밝은', blocks.light],
  ] as const) {
    test(`${theme} 테마의 글자색은 모든 면에서 4.5:1 이상이다`, () => {
      const low: string[] = [];
      for (const color of TEXT_COLORS) {
        for (const surface of SURFACES) {
          const ratio = contrast(vars.get(color) ?? '', vars.get(surface) ?? '');
          if (ratio < 4.5) {
            low.push(`${color} on ${surface}: ${ratio.toFixed(2)}`);
          }
        }
      }
      expect(low).toEqual([]);
    });
  }
});

describe('토큰 읽기', () => {
  test('주석을 지우고 처음 나온 블록만 본다', () => {
    const css =
      '/* :root { --x: 1 } */\n:root { --a: #fff; --b:  1px   2px; }\n:root { --a: #000; }\n:root[data-theme="light"] { --a: #111 }';
    const b = readTokenBlocks(css);
    expect([...b.dark]).toEqual([
      ['--a', '#fff'],
      ['--b', '1px 2px'],
    ]);
    expect(b.light.get('--a')).toBe('#111');
  });

  test('차이는 틀의 변수만 본다', () => {
    const want = new Map([
      ['--a', '#FFF'],
      ['--b', '1px'],
    ]);
    const have = new Map([
      ['--a', '#fff'],
      ['--c', '2px'],
    ]);
    expect(tokenDiffs(want, have)).toEqual(['--b 가 없습니다(틀: 1px)']);
  });

  test('포인트 색은 제품이 고른다. 없는 것만 알린다', () => {
    const want = new Map([
      ['--accent', '#7c7ff5'],
      ['--accent2', '#a78bfa'],
    ]);
    expect(tokenDiffs(want, new Map([['--accent', '#1398ad']]))).toEqual(['--accent2 가 없습니다(틀: #a78bfa)']);
  });

  test('대비 계산', () => {
    expect(contrast('#000', '#fff')).toBeCloseTo(21, 5);
    expect(contrast('#fff', '#fff')).toBeCloseTo(1, 5);
    expect(() => contrast('red', '#fff')).toThrow('색 꼴이 아닙니다');
  });
});
