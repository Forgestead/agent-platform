import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { renderEpisode, VisualProblemError } from '../src/render/render-episode.ts';
import { silentSpeech } from '../src/render/speech.ts';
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
      const result = await renderEpisode({
        visual,
        cover: { title: visual.title, series: '시험 과목', part: null },
        speech: silentSpeech(7),
        outDir,
        browserPath: browserPath!,
        ffmpegPath: ffmpegPath!,
        signal: new AbortController().signal,
      });
      // 제목 3 + 앞 여유 0.6 + 음성 1 + 끝 여유 0.9
      expect(result.seconds).toBeCloseTo(5.5);
      expect(result.overflow).toEqual([]);
      expect(result.captured).toBeLessThan(result.frames);
      expect(await Bun.file(result.videoPath).exists()).toBe(true);
      expect(await Bun.file(result.posterPath).exists()).toBe(true);
      expect(await Bun.file(result.captionsPath).text()).toContain('가가가가가가가');
      const probe = Bun.spawnSync([ffmpegPath!, '-hide_banner', '-i', result.videoPath], { stderr: 'pipe' });
      const info = probe.stderr.toString();
      expect(info).toContain('1920x1080');
      expect(info).toMatch(/Duration: 00:00:05\.[4-6]/);
    },
    60_000,
  );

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
