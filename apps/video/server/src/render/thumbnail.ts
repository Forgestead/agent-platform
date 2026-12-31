import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdir, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { LookName } from '../api/looks.ts';
import { thumbLines, type ThumbnailDesign } from '../api/publish-kit.ts';
import type { EpisodeVisual } from '../api/visual.ts';
import { escapeHtml } from './element-html.ts';
import { retryStalled, seek, StageBrowser } from './frames.ts';
import { buildPage } from './page.ts';
import { prepareStage } from './stage-bundle.ts';
import { WIDTH } from './theme.ts';
import { buildTimeline } from './timeline.ts';

/** 썸네일 그림: 고른 장면의 한 순간을 바탕으로, 작은 크기에서도 읽히는 굵은 문구를 얹는다. */
export interface ThumbnailOptions {
  readonly visual: EpisodeVisual;
  /** 시리즈의 색. 영상과 같아야 한다. */
  readonly look: LookName | null;
  readonly designs: readonly ThumbnailDesign[];
  readonly outDir: string;
  readonly browserPath: string;
}

/** 그림마다 파일 이름을 차례대로 돌려준다. */
export type RenderThumbnails = (options: ThumbnailOptions) => Promise<string[]>;

/** 바탕만 뽑으므로 박자의 길이는 실제 음성이 아니라 이 값으로 본다(초). */
const BEAT_SEC = 3;
/** 박자가 시작한 뒤 이만큼 지난 화면을 쓴다. 벌어지는 일(꺼짐, 고장)이 한창인 때다. */
const MOMENT = 0.35;
/** AI 가 지은 장면은 움직임이 끝나야 뜻이 보인다(다 쌓인 모습, 다 이어진 모습). */
const SETTLED = 0.85;
const LEFT_PX = 90;

/** 영상은 어두운 바탕이라 목록에서 묻힌다. 바탕은 밝히고 문구 뒤만 어둡게 한다. */
const CSS = `
canvas.world{filter:brightness(1.4) saturate(1.2)}
header.heading{display:none}
section.thumb{background:radial-gradient(1300px 800px at 12% 78%,rgba(0,0,0,.8),rgba(0,0,0,.45) 55%,rgba(0,0,0,0))}
section.thumb::before{display:none}
.thumb div{position:absolute;left:${LEFT_PX}px;bottom:70px;color:#fff;font-weight:800;line-height:1.1;letter-spacing:-.04em;white-space:nowrap;text-shadow:0 8px 30px rgba(0,0,0,.75);-webkit-text-stroke:3px rgba(0,0,0,.35);paint-order:stroke fill}
.thumb em{font-style:normal;color:#ffe14a}
`;

/** 가장 긴 줄이 화면 폭을 넘지 않는 글자 크기. 한글 한 자는 글자 크기만큼 넓다고 본다. */
export function thumbFontPx(text: string): number {
  const longest = Math.max(1, ...thumbLines(text).map((l) => [...l].length));
  return Math.min(300, Math.floor((WIDTH - LEFT_PX * 2) / longest));
}

export function thumbHtml(text: string, from: number, end: number): string {
  const lines = text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => escapeHtml(l.trim()).replace(/\*\*(.+?)\*\*/g, '<em>$1</em>'));
  return (
    `<style>${CSS}</style><section class="scene thumb" data-scene="__cover" data-start="${from}" data-end="${end}">` +
    `<div style="font-size:${thumbFontPx(text)}px">${lines.join('<br>')}</div></section>`
  );
}

/** 썸네일 하나의 쪽과 찍을 시각. */
export function thumbnailPage(
  visual: EpisodeVisual,
  design: ThumbnailDesign,
  look: LookName | null = null,
): { readonly html: string; readonly at: number } {
  const scene = visual.scenes.find((s) => s.id === design.sceneId);
  if (scene?.beats[design.beat - 1] === undefined) {
    throw new Error(`썸네일의 바탕 장면이 없습니다(${design.sceneId}, 박자 ${design.beat}).`);
  }
  const one = { ...visual, scenes: [scene] };
  const timeline = buildTimeline(one, [scene.beats.map(() => BEAT_SEC)]);
  const beat = timeline.scenes[0]!.beats[design.beat - 1]!;
  const at = beat.start + (beat.end - beat.start) * (scene.world?.model == null ? MOMENT : SETTLED);
  // 글은 나타나는 움직임이 끝난 뒤여야 한다
  const html = buildPage(
    one,
    timeline,
    { title: '', series: null, part: null, look },
    { from: at - 1, html: thumbHtml(design.text, at - 1, timeline.total + 1) },
  );
  return { html, at };
}

export async function renderThumbnails(options: ThumbnailOptions): Promise<string[]> {
  const { visual, designs, outDir } = options;
  await mkdir(outDir, { recursive: true });
  if (visual.scenes.some((s) => s.world != null)) {
    await prepareStage(() => mkdtempSync(join(tmpdir(), 'va-stage-')));
  }
  const browser = new StageBrowser(options.browserPath);
  const files: string[] = [];
  try {
    for (const design of designs) {
      const { html, at } = thumbnailPage(visual, design, options.look);
      const name = `${createHash('sha256').update(`${at}\n${html}`).digest('hex').slice(0, 24)}.jpg`;
      const path = join(outDir, name);
      if (!existsSync(path)) {
        await retryStalled(browser, async () => {
          const { page } = await browser.load(html, null);
          await seek(page, at);
          // 1920x1080 JPEG 는 유튜브 썸네일 한계(2MB)를 넘지 않는다
          await page.screenshot({ type: 'jpeg', quality: 88, path: `${path}.part.jpg` });
        });
        await rename(`${path}.part.jpg`, path);
      }
      files.push(name);
    }
  } finally {
    await browser.close();
  }
  return files;
}
