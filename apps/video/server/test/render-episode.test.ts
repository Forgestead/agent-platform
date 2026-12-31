import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';
import { errors } from 'playwright-core';

import { VisualProblemError } from '../src/render/compose.ts';
import { retryStalled, StageBrowser } from '../src/render/frames.ts';
import { buildPage } from '../src/render/page.ts';
import { renderEpisode } from '../src/render/render-episode.ts';
import { silentSpeech } from '../src/render/speech.ts';
import { CELL_PX, ITEM_FONT_CELLS } from '../src/render/theme.ts';
import { buildTimeline } from '../src/render/timeline.ts';
import { findBrowser, findFfmpeg } from '../src/render/tools-locate.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';

/**
 * 실제 브라우저와 ffmpeg 로 짧은 영상을 만든다. 둘 중 하나라도 없는 PC(CI 러너 등)에서는 건너뛴다.
 */
const browserPath = findBrowser(null);
const ffmpegPath = findFfmpeg(null);
const ready = browserPath !== null && ffmpegPath !== null;

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) {
    rmSync(d, { recursive: true, force: true });
  }
});

const visual = parseEpisodeVisual({
  title: '짧은 시험 영상',
  scenes: [
    {
      id: 'one',
      heading: '장면 하나',
      elements: [
        { id: 'a', kind: 'box', at: [2, 2], size: [3, 1.5], label: '상자 A' },
        { id: 'b', kind: 'box', at: [10, 2], size: [3, 1.5], label: '상자 B', shape: 'cylinder' },
        { id: 'ab', kind: 'arrow', from: 'a', to: 'b', label: '보낸다', dashed: true },
        { id: 'f', kind: 'formula', at: [4, 5], size: [8, 1.5], tex: 'x = \\frac{a}{b}' },
      ],
      beats: [{ say: '가'.repeat(7), show: ['ab', 'f'], focus: ['b'] }],
    },
  ],
});

describe('영상 한 편 만들기', () => {
  test.skipIf(!ready)(
    '박자 음성 길이대로 시간표를 짜서 mp4, 소리, 자막, 썸네일 바탕을 만든다',
    async () => {
      const outDir = mkdtempSync(join(tmpdir(), 'va-render-'));
      dirs.push(outDir);
      const options = {
        visual,
        cover: { title: visual.title, series: '시험 과목', part: null },
        speech: silentSpeech(7),
        outDir,
        browserPath: browserPath!,
        ffmpegPath: ffmpegPath!,
        signal: new AbortController().signal,
      };
      const result = await renderEpisode(options);
      // 제목 3 + 앞 여유 0.35 + 음성 1 + 끝 여유 0.5, 프레임 배수로 올림
      expect(result.seconds).toBeCloseTo(4.8667, 3);
      expect(result.overflow).toEqual([]);
      expect(result.captured).toBeLessThan(result.frames);
      expect(await Bun.file(result.videoPath).exists()).toBe(true);
      expect(await Bun.file(result.posterPath).exists()).toBe(true);
      expect(await Bun.file(result.captionsPath).text()).toContain('가가가가가가가');
      const probe = Bun.spawnSync([ffmpegPath!, '-hide_banner', '-i', result.videoPath], { stderr: 'pipe' });
      const info = probe.stderr.toString();
      expect(info).toContain('1920x1080');
      expect(info).toMatch(/Duration: 00:00:04\.[8-9]/);
      expect(result.segments).toEqual({ made: 2, total: 2 });

      // 뒤에 장면을 더하면 앞의 조각은 다시 쓴다.
      const added = {
        ...visual.scenes[0]!,
        id: 'two',
        elements: [
          {
            id: 'long',
            kind: 'box' as const,
            at: [2, 2] as const,
            size: [2, 1] as const,
            label: '상자',
          },
        ],
        beats: [{ ...visual.scenes[0]!.beats[0]!, show: ['long'], focus: [] }],
      };
      const longer = await renderEpisode({
        ...options,
        visual: parseEpisodeVisual({ ...visual, scenes: [...visual.scenes, added] }),
      });
      expect(longer.segments).toEqual({ made: 1, total: 3 });
      const again = await renderEpisode({ ...options, visual });
      expect([again.segments, again.captured]).toEqual([{ made: 0, total: 2 }, 0]);
      expect(Bun.spawnSync([ffmpegPath!, '-hide_banner', '-i', again.videoPath], { stderr: 'pipe' }).stderr.toString()).toMatch(
        /Duration: 00:00:04\.[8-9]/,
      );
    },
    // 브라우저가 멈추면 다시 켜는 시간까지 기다린다(`frames.ts`)
    180_000,
  );

  test.skipIf(!ready)(
    '넘치는 글자는 줄이고, 그래도 넘치면 그 장면의 요소만 알린다',
    async () => {
      const box = (id: string, label: string) => ({
        id,
        heading: null,
        elements: [{ id: `${id}-box`, kind: 'box', at: [2, 2], size: [2, 1], label }],
        beats: [{ say: '말', show: [] }],
      });
      const long = '아주 긴 이름의 상자가 여기에 들어가서 넘치는지 봅니다 정말로 깁니다';
      const spec = parseEpisodeVisual({ title: 't', scenes: [box('one', long), box('two', '조금 긴 상자의 이름')] });
      const html = buildPage(spec, buildTimeline(spec, [[1], [1]]), { title: 't', series: null, part: null });
      const browser = new StageBrowser(browserPath!);
      try {
        expect((await retryStalled(browser, () => browser.load(html, 'one'))).overflow).toEqual(['one-box']);
        const { overflow, size } = await retryStalled(browser, async () => {
          const { page, overflow } = await browser.load(html, 'two');
          const fit = page.locator('[data-scene=two] .fit');
          return { overflow, size: await fit.evaluate((el) => (el as { style: { fontSize: string } }).style.fontSize) };
        });
        expect(overflow).toEqual([]);
        expect(parseFloat(size)).toBeLessThan(CELL_PX * ITEM_FONT_CELLS);
      } finally {
        await browser.close();
      }
    },
    // 브라우저가 멈추면 다시 켜는 시간까지 기다린다(`frames.ts`)
    180_000,
  );

  test('브라우저가 멈추면 닫고 다시 하고, 다른 오류와 거듭된 멈춤은 그대로 던진다', async () => {
    let closed = 0;
    const browser = {
      close: () => {
        closed++;
        return Promise.resolve();
      },
    };
    const failing = (times: number, error: Error) => {
      let left = times;
      return () => (left-- > 0 ? Promise.reject(error) : Promise.resolve('됨'));
    };
    const stalled = new errors.TimeoutError('멈춤');
    expect(await retryStalled(browser, failing(2, stalled))).toBe('됨');
    expect(closed).toBe(2);
    await expect(retryStalled(browser, failing(3, stalled))).rejects.toBe(stalled);
    closed = 0;
    await expect(retryStalled(browser, failing(1, new Error('다른 이유')))).rejects.toThrow('다른 이유');
    expect(closed).toBe(0);
  });

  test('설계에 고칠 것이 있으면 브라우저를 열기 전에 이유를 모아 던진다', async () => {
    const bad = parseEpisodeVisual({
      title: 't',
      scenes: [{ id: 's', heading: null, elements: [], beats: [{ say: '말', show: ['nope'] }] }],
    });
    const run = renderEpisode({
      visual: bad,
      cover: { title: 't', series: null, part: null },
      speech: silentSpeech(),
      outDir: join(tmpdir(), 'va-never'),
      browserPath: '/없음',
      ffmpegPath: '/없음',
      signal: new AbortController().signal,
    });
    expect(run).rejects.toBeInstanceOf(VisualProblemError);
  });
});
