import { copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { log } from '@forgestead/agent-core/log.ts';
import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { type Browser, chromium, errors, type Page } from 'playwright-core';

import { type Segment, SegmentCache } from './segments.ts';
import { FPS, frameOf } from './theme.ts';

/**
 * 조각(`segments.ts`)마다 장면 쪽을 브라우저로 열어 프레임을 찍고 mp4 로 만든 뒤, 이어 붙여 소리와 묶는다.
 * 전에 찍은 같은 조각은 다시 쓴다. 조각 안에서도 움직이는 구간의 프레임만 새로 찍고, 멈춘 구간은 앞 프레임을 다시 보낸다.
 */

export interface FrameJob {
  readonly segments: readonly Segment[];
  /** 조각을 두는 폴더. */
  readonly segmentsDir: string;
  /** 세로 영상(쇼츠). */
  readonly tall?: boolean;
  readonly audioPath: string;
  readonly outPath: string;
  /** 첫 화면(제목 화면이 다 나타난 때)을 이 경로에 PNG 로 남긴다(썸네일 바탕). */
  readonly posterPath: string;
  readonly browserPath: string;
  readonly ffmpegPath: string;
  readonly signal: AbortSignal;
  /** 진행(0~1). 다시 쓰는 조각을 포함한 프레임 비율이다. */
  readonly onProgress?: (ratio: number) => void;
}

export interface FrameResult {
  readonly frames: number;
  /** 이번에 브라우저로 찍은 프레임. */
  readonly captured: number;
  /** 새로 만든 조각과 전체 조각(제목 화면 포함). */
  readonly segments: { readonly made: number; readonly total: number };
  /** 글자를 줄여도 자리에 넘친 요소 id. */
  readonly overflow: readonly string[];
}

/**
 * 모든 호출에 시간을 정하고, 넘으면 브라우저를 다시 켜서 그 조각을 다시 찍는다. Bun 1.3.14 에서 브라우저와 잇는 관이 드물게(수십
 * 번에 한 번) 끊긴 채로 남아 넣었다. 1.5.0 에서는 나타나지 않지만, 브라우저가 멈추는 다른 까닭에도 듣도록 남긴다.
 */
const CALL_TIMEOUT_MS = 30_000;
const SEGMENT_TRIES = 3;
const LAUNCH_TIMEOUT_MS = 20_000;
const CLOSE_TIMEOUT_MS = 10_000;

/** 브라우저 호출 하나. 제때 돌아오지 않으면 `TimeoutError` 를 던진다. */
export async function within<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new errors.TimeoutError('브라우저가 응답하지 않습니다. 영상을 다시 만드세요.')), CALL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([call, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** 3D 장면을 그리는 길. Mac 은 화면 없이도 그래픽 장치를 쓰고, 장치가 없는 서버는 소프트웨어로 그린다(느리지만 같은 화면). */
const GL_ARGS: readonly string[] =
  process.platform === 'darwin'
    ? ['--use-angle=metal', '--ignore-gpu-blocklist']
    : process.platform === 'win32'
      ? ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
      : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

function launch(executablePath: string): Promise<Browser> {
  return chromium.launch({
    executablePath,
    headless: true,
    env: cleanEnv(),
    args: ['--allow-file-access-from-files', '--font-render-hinting=none', '--disable-lcd-text', ...GL_ARGS],
    timeout: LAUNCH_TIMEOUT_MS,
  });
}

/** 장면 쪽을 여는 브라우저. 쪽은 파일로 써서 연다(글꼴, 수식 CSS 가 `file://` 이다). */
export class StageBrowser {
  readonly #open: () => Promise<{ page: Page; close: () => Promise<void> }>;
  #dir: string | null = null;
  #opened: { page: Page; close: () => Promise<void> } | null = null;

  constructor(browserPath: string, tall = false) {
    this.#open = async () => {
      const browser = await launch(browserPath);
      // 할 일은 끝난 뒤라 닫힘을 끝내 알리지 않아도 넘어간다(편 작업이 영영 끝나지 않는 것을 막는다)
      const close = () => Promise.race([browser.close().catch(() => undefined), Bun.sleep(CLOSE_TIMEOUT_MS)]);
      try {
        return { page: await within(browser.newPage({ viewport: frameOf(tall), deviceScaleFactor: 1 })), close };
      } catch (error) {
        await close();
        throw error;
      }
    };
  }

  /** 쪽을 열고 글자를 맞춘다. 브라우저는 처음 부를 때 띄운다. 넘친 요소는 `sceneId` 의 것만 센다. */
  async load(html: string, sceneId: string | null): Promise<{ page: Page; overflow: string[] }> {
    this.#dir ??= await mkdtemp(join(tmpdir(), 'va-page-'));
    this.#opened ??= await this.#open();
    const { page } = this.#opened;
    const file = join(this.#dir, 'episode.html');
    await writeFile(file, html, 'utf8');
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
    await within(
      page.evaluate(() =>
        (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined),
      ),
    );
    await within(
      page.evaluate(() => (globalThis as unknown as { __stage?: { ready: Promise<void> } }).__stage?.ready.then(() => undefined)),
    );
    const overflow = await within(
      page.evaluate((id) => (globalThis as unknown as { __fit: (scene: string | null) => string[] }).__fit(id), sceneId),
    );
    return { page, overflow };
  }

  /** 닫는다. 그 뒤 `load` 를 부르면 새로 켠다. */
  async close(): Promise<void> {
    const opened = this.#opened;
    this.#opened = null;
    await opened?.close();
    if (this.#dir !== null) {
      await rm(this.#dir, { recursive: true, force: true });
      this.#dir = null;
    }
  }
}

export function seek(page: Page, t: number): Promise<void> {
  return within(page.evaluate((at) => (globalThis as unknown as { __seek: (t: number) => void }).__seek(at), t));
}

/**
 * ffmpeg 입력에 쓴다. ffmpeg 가 먼저 끝나면(오류) 관이 끊기는데, 그때는 쓰기를 그만두고 종료 코드로 판단한다
 * (`EPIPE` 를 던지지 않는다).
 */
async function pipe(write: () => unknown): Promise<void> {
  try {
    await write();
  } catch (error) {
    if ((error as { code?: string }).code !== 'EPIPE') {
      throw error;
    }
  }
}

/** ffmpeg 하나를 돌린다. `feed` 가 입력을 쓰고, 실패나 멈춤이면 프로세스를 끝내고 던진다. */
async function ffmpeg(
  job: Pick<FrameJob, 'ffmpegPath' | 'signal'>,
  args: readonly string[],
  feed: (stdin: Bun.FileSink) => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  stopIfAborted(job.signal);
  const child = Bun.spawn([job.ffmpegPath, '-y', '-hide_banner', '-loglevel', 'error', ...args], {
    stdin: 'pipe',
    stdout: 'ignore',
    stderr: 'pipe',
    env: cleanEnv(),
  });
  const stop = () => child.kill();
  job.signal.addEventListener('abort', stop, { once: true });
  try {
    await feed(child.stdin);
    await pipe(() => child.stdin.end());
    const code = await child.exited;
    stopIfAborted(job.signal);
    if (code !== 0) {
      const err = (await new Response(child.stderr).text()).trim().split('\n').slice(-5).join('\n');
      throw new Error(`ffmpeg 가 영상을 만들지 못했습니다(종료 코드 ${code}): ${err}`);
    }
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    job.signal.removeEventListener('abort', stop);
  }
}

const STOPPED = '렌더링을 멈췄습니다.';

function stopIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error(STOPPED);
  }
}

/** 함께 띄우는 브라우저 수. 다른 일을 할 수 있게 코어의 절반만 쓴다. */
function workers(): number {
  return Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
}

export async function renderFrames(job: FrameJob): Promise<FrameResult> {
  await mkdir(job.segmentsDir, { recursive: true });
  const cache = new SegmentCache(job.segmentsDir);
  const frames = job.segments.reduce((n, s) => n + s.capture.length, 0);
  const overflow: string[] = [];
  let done = 0;
  let captured = 0;
  let made = 0;
  const missing: Segment[] = [];
  for (const s of job.segments) {
    const found = await cache.find(s);
    if (found === null) {
      missing.push(s);
    } else {
      overflow.push(...found.overflow);
      done += s.capture.length;
    }
  }
  // 긴 조각부터 나눠야 마지막에 하나만 남아 오래 걸리지 않는다
  missing.sort((a, b) => b.capture.length - a.capture.length);
  const failed = new AbortController();
  const part = { ...job, signal: AbortSignal.any([job.signal, failed.signal]) };
  const work = async () => {
    const browser = new StageBrowser(job.browserPath, job.tall);
    try {
      for (let s = missing.shift(); s !== undefined; s = missing.shift()) {
        const current = s;
        let counted = 0;
        const count = (i: number) => {
          done += i - counted;
          counted = i;
          job.onProgress?.(done / frames);
        };
        overflow.push(...(await retryStalled(browser, () => makeSegment(part, browser, cache, current, count))));
        count(current.capture.length);
        captured += current.capture.filter(Boolean).length;
        made++;
      }
    } catch (error) {
      failed.abort();
      throw error;
    } finally {
      await browser.close();
    }
  };
  const ends = await Promise.allSettled(Array.from({ length: Math.min(workers(), missing.length) }, work));
  stopIfAborted(job.signal);
  const broken = ends.flatMap((e) => (e.status === 'rejected' ? [e.reason as Error] : []));
  if (broken.length > 0) {
    // 하나가 실패하면 나머지는 멈추므로 까닭은 멈춤이 아닌 것에 있다
    throw broken.find((e) => e.message !== STOPPED) ?? broken[0]!;
  }
  await joinSegments(job, cache);
  await copyFile(cache.poster(job.segments[0]!), job.posterPath);
  await cache.prune(job.segments);
  return { frames, captured, segments: { made, total: job.segments.length }, overflow };
}

/** 브라우저가 멈췄으면 닫고 그 조각을 처음부터 다시 찍는다(다음 `load` 가 새로 켠다). */
export async function retryStalled<T>(browser: Pick<StageBrowser, 'close'>, work: () => Promise<T>): Promise<T> {
  for (let left = SEGMENT_TRIES - 1; ; left--) {
    try {
      return await work();
    } catch (error) {
      if (left === 0 || !(error instanceof errors.TimeoutError)) {
        throw error;
      }
      log.warn('브라우저가 응답하지 않아 다시 켜고 이어 갑니다.');
      await browser.close();
    }
  }
}

/** 조각 하나를 찍는다. 넘친 요소 id 를 돌려준다. */
async function makeSegment(
  job: FrameJob,
  browser: StageBrowser,
  cache: SegmentCache,
  s: Segment,
  onFrame: (index: number) => void,
): Promise<readonly string[]> {
  stopIfAborted(job.signal);
  const { page, overflow } = await browser.load(s.html, s.sceneId);
  if (s.capture.length === 0) {
    await snapPoster(page, cache, s);
    await cache.finish(s, { overflow });
    return overflow;
  }
  const encode = [
    ...['-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0'],
    // B 프레임이 없어야 조각의 시각이 0 에서 시작해, 다시 압축하지 않고 이어 붙여도 어긋나지 않는다
    ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-bf', '0', '-pix_fmt', 'yuv420p', '-r', String(FPS)],
    cache.video(s),
  ];
  await ffmpeg(job, encode, async (stdin) => {
    let last: Uint8Array | null = null;
    for (let i = 0; i < s.capture.length; i++) {
      stopIfAborted(job.signal);
      if (s.capture[i] === true || last === null) {
        await seek(page, (s.from + i) / FPS);
        last = await page.screenshot({ type: 'jpeg', quality: 92 });
      }
      await pipe(() => stdin.write(last!));
      if (i % 30 === 0) {
        await pipe(() => stdin.flush());
        onFrame(i);
      }
    }
  });
  await snapPoster(page, cache, s);
  await cache.finish(s, { overflow });
  return overflow;
}

async function snapPoster(page: Page, cache: SegmentCache, s: Segment): Promise<void> {
  if (s.posterAt !== null) {
    await seek(page, s.posterAt);
    await page.screenshot({ type: 'png', path: cache.poster(s) });
  }
}

/** 조각을 이어 붙이고(다시 압축하지 않는다) 소리와 묶는다. 다 만든 뒤에 이름을 바꿔, 멈춰도 앞 영상이 남는다. */
async function joinSegments(job: FrameJob, cache: SegmentCache): Promise<void> {
  const list = join(job.segmentsDir, 'list.txt');
  await writeFile(
    list,
    job.segments
      .filter((s) => s.capture.length > 0)
      .map((s) => `file '${basename(cache.video(s))}'\n`)
      .join(''),
    'utf8',
  );
  const part = `${job.outPath}.part.mp4`;
  try {
    await ffmpeg(job, [
      ...['-f', 'concat', '-i', list, '-i', job.audioPath, '-map', '0:v', '-map', '1:a'],
      ...['-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', part],
    ]);
    await rename(part, job.outPath);
  } finally {
    await rm(part, { force: true });
  }
}
