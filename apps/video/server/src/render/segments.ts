import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { EpisodeVisual } from '../api/visual.ts';
import { withoutAssetDirs } from './assets.ts';
import { buildPage, type CoverInfo } from './page.ts';
import { FPS } from './theme.ts';
import { buildTimeline, COVER_SEC, coverSec, framesToCapture } from './timeline.ts';

/**
 * 영상을 제목 화면과 장면마다의 조각으로 나눈다. 조각은 그 조각만의 쪽(HTML)으로 찍고 쪽의 해시로 캐시하므로, 한 장면을
 * 고치면 그 장면과 바로 뒤 장면(앞 장면 위로 겹쳐 나타난다)만 다시 찍는다.
 *
 * 쪽에는 그 장면과 바로 앞 장면만 싣는다. 모습에 영향을 주는 것(설계, 음성 길이, 제목, CSS, 움직임 코드)이 모두 쪽 안에
 * 있어서 해시가 같으면 화면도 같다. 장면의 앞뒤 자리나 번호는 쪽에 없으므로 장면을 빼거나 옮겨도 나머지를 다시 쓴다.
 */

/** 쪽에 드러나지 않는 것(찍는 화질, ffmpeg 인자, `__fit` 부르는 법)을 바꾸면 올린다. */
export const SEGMENT_VERSION = 2;

export interface Segment {
  /** 캐시 파일 이름(쪽의 해시). */
  readonly key: string;
  readonly html: string;
  /** 첫 프레임의 시각은 `from / FPS`(이 쪽의 시각). */
  readonly from: number;
  /** 프레임마다 새로 찍을지. */
  readonly capture: readonly boolean[];
  /** 이 조각의 장면 id. 제목 화면이면 null. */
  readonly sceneId: string | null;
  /** 썸네일 바탕을 찍을 시각(제목 화면만). */
  readonly posterAt: number | null;
}

const NO_COVER: CoverInfo = { title: '', series: null, part: null };

export function segmentsOf(visual: EpisodeVisual, durations: readonly (readonly number[])[], cover: CoverInfo): Segment[] {
  const title = coverSec(visual) === 0 ? posterOf(visual, durations, cover) : segment({ ...visual, scenes: [] }, [], cover, null);
  const scenes = visual.scenes.map((scene, i) =>
    // 첫 장면 밑에는 제목 화면이, 나머지 장면 밑에는 앞 장면이 남아 있다
    i === 0
      ? segment({ ...visual, scenes: [scene] }, [durations[0]!], cover, scene.id)
      : segment(
          { ...visual, scenes: [visual.scenes[i - 1]!, scene] },
          [durations[i - 1]!, durations[i]!],
          { ...NO_COVER, look: cover.look ?? null, tall: cover.tall ?? false },
          scene.id,
        ),
  );
  return [title, ...scenes];
}

/** 3D 로 시작하는 영상은 제목 화면이 없다. 첫 장면 위에 제목을 얹은 썸네일 바탕만 찍는다(프레임 0개). */
function posterOf(visual: EpisodeVisual, durations: readonly (readonly number[])[], cover: CoverInfo): Segment {
  const first = { ...visual, scenes: [visual.scenes[0]!] };
  const timeline = buildTimeline(first, [durations[0]!]);
  const beat = timeline.scenes[0]!.beats[0]!;
  // 첫 샷이 자리를 잡은 때
  const at = Math.min(beat.start + (beat.end - beat.start) * 0.6, timeline.total - 0.5);
  // 쇼츠의 바탕에는 제목을 얹지 않는다
  const html = buildPage(first, timeline, cover, { from: at - 1, ...(cover.tall === true ? { html: '' } : {}) });
  return { key: keyOf(0, html), html, from: 0, capture: [], sceneId: null, posterAt: at };
}

function keyOf(from: number, html: string): string {
  return createHash('sha256')
    .update(`${SEGMENT_VERSION}\n${from}\n${withoutAssetDirs(html)}`)
    .digest('hex')
    .slice(0, 24);
}

function segment(visual: EpisodeVisual, durations: readonly (readonly number[])[], cover: CoverInfo, sceneId: string | null): Segment {
  const timeline = buildTimeline(visual, durations);
  const html = buildPage(visual, timeline, cover);
  const plan = framesToCapture(timeline, FPS);
  const from = Math.round((timeline.scenes.at(-1)?.start ?? 0) * FPS);
  return {
    key: keyOf(from, html),
    html,
    from,
    capture: plan.slice(from).map((c, i) => i === 0 || c),
    sceneId,
    posterAt: sceneId === null ? COVER_SEC - 0.5 : null,
  };
}

/** 조각을 찍고 남기는 것. 이 파일이 있으면 조각이 온전하다(영상을 다 쓴 뒤에 쓴다). */
interface SegmentNote {
  readonly overflow: readonly string[];
}

/** 조각 캐시 폴더(`segments/`): `<키>.mp4`, `<키>.json`, 제목 화면은 `<키>.png`. */
export class SegmentCache {
  constructor(readonly dir: string) {}

  video(s: Segment): string {
    return join(this.dir, `${s.key}.mp4`);
  }

  poster(s: Segment): string {
    return join(this.dir, `${s.key}.png`);
  }

  #note(s: Segment): string {
    return join(this.dir, `${s.key}.json`);
  }

  /** 다시 쓸 수 있는 조각이면 남긴 것, 아니면 null. */
  async find(s: Segment): Promise<SegmentNote | null> {
    if ((s.capture.length > 0 && !existsSync(this.video(s))) || (s.posterAt !== null && !existsSync(this.poster(s)))) {
      return null;
    }
    try {
      return JSON.parse(await readFile(this.#note(s), 'utf8')) as SegmentNote;
    } catch {
      return null;
    }
  }

  async finish(s: Segment, note: SegmentNote): Promise<void> {
    await writeFile(this.#note(s), JSON.stringify(note), 'utf8');
  }

  /** 이번 영상에 쓰지 않은 조각을 지운다. */
  async prune(used: readonly Segment[]): Promise<void> {
    const keep = new Set(used.map((s) => s.key));
    for (const name of await readdir(this.dir)) {
      if (/^[0-9a-f]{24}\.(mp4|json|png)$/.test(name) && !keep.has(name.slice(0, 24))) {
        await rm(join(this.dir, name), { force: true });
      }
    }
  }
}
