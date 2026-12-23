/**
 * 시료 화면 설계로 영상 한 편을 만든다(토큰을 쓰지 않는다, 음성은 정적).
 *
 *   bun run render:sample [설계.json] [출력 폴더]
 *
 * 기본 설계는 `scripts/samples/raid-0.json`, 출력은 `.render-sample/` 이다. 브라우저와 ffmpeg 는 `.env` 와 같은
 * 키(VIDEO_AGENT_BROWSER, VIDEO_AGENT_FFMPEG)를 OS 환경변수로 받거나 스스로 찾는다.
 */
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { renderEpisode } from '../src/render/render-episode.ts';
import { silentSpeech } from '../src/render/speech.ts';
import { BROWSER_MISSING, FFMPEG_MISSING, findBrowser, findFfmpeg } from '../src/render/tools-locate.ts';
import { parseEpisodeVisual } from '../src/render/visual-schema.ts';

const specPath = resolve(process.argv[2] ?? join(import.meta.dir, 'samples/raid-0.json'));
const outDir = resolve(process.argv[3] ?? '.render-sample');

const browserPath = findBrowser(process.env['VIDEO_AGENT_BROWSER']?.trim() || null);
const ffmpegPath = findFfmpeg(process.env['VIDEO_AGENT_FFMPEG']?.trim() || null);
if (browserPath === null || ffmpegPath === null) {
  console.error(browserPath === null ? BROWSER_MISSING : FFMPEG_MISSING);
  process.exit(1);
}

const visual = parseEpisodeVisual(JSON.parse(await readFile(specPath, 'utf8')));
const started = performance.now();
let lastStep = '';
const result = await renderEpisode({
  visual,
  cover: { title: visual.title, series: 'AI 데이터 시스템 및 인프라 · 3주차', part: '시료' },
  speech: silentSpeech(),
  outDir,
  browserPath,
  ffmpegPath,
  signal: new AbortController().signal,
  onProgress: (step, ratio) => {
    const line = `${step} ${Math.round(ratio * 100)}%`;
    if (line !== lastStep && (ratio === 1 || Math.round(ratio * 100) % 10 === 0)) {
      console.log(line);
      lastStep = line;
    }
  },
});
console.log(
  `영상: ${result.videoPath} (${result.seconds.toFixed(1)}초, 프레임 ${result.frames}개 중 ${result.captured}개 찍음, 조각 ${result.segments.total}개 중 ${result.segments.made}개 새로 만듦)`,
);
console.log(`자막: ${result.captionsPath}, 썸네일 바탕: ${result.posterPath}`);
if (result.overflow.length > 0) {
  console.log(`자리에 넘친 요소: ${result.overflow.join(', ')}`);
}
console.log(`걸린 시간 ${((performance.now() - started) / 1000).toFixed(1)}초`);
