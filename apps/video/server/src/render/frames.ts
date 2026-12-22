import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';
import { type Browser, chromium, type Page } from 'playwright-core';

import { FPS, HEIGHT, WIDTH } from './theme.ts';
import { framesToCapture, type Timeline } from './timeline.ts';

/**
 * 장면 쪽을 브라우저로 열어 프레임을 찍고 ffmpeg 로 소리와 묶어 mp4 를 만든다.
 * 움직이는 구간의 프레임만 새로 찍고, 멈춘 구간은 앞 프레임을 다시 보낸다(`framesToCapture`).
 */

export interface FrameJob {
  readonly html: string;
  readonly timeline: Timeline;
  readonly audioPath: string;
  readonly outPath: string;
  /** 첫 화면(제목 화면이 다 나타난 때)을 이 경로에 PNG 로 남긴다(썸네일 바탕). null 이면 남기지 않는다. */
  readonly posterPath: string | null;
  readonly browserPath: string;
  readonly ffmpegPath: string;
  readonly signal: AbortSignal;
  /** 진행(0~1). 찍은 프레임 비율이다. */
  readonly onProgress?: (ratio: number) => void;
}

export interface FrameResult {
  readonly frames: number;
  readonly captured: number;
  /** 글자를 줄여도 자리에 넘친 요소 id. */
  readonly overflow: readonly string[];
}

/** 장면 쪽을 파일로 써서 연다(글꼴, 수식 CSS 가 `file://` 이다). */
export async function openPage(browserPath: string, html: string): Promise<{ browser: Browser; page: Page; dispose: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'va-page-'));
  const file = join(dir, 'episode.html');
  await writeFile(file, html, 'utf8');
  const browser = await chromium.launch({
    executablePath: browserPath,
    headless: true,
    env: cleanEnv(),
    args: ['--allow-file-access-from-files', '--font-render-hinting=none', '--disable-lcd-text'],
  });
  const dispose = async () => {
    await browser.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true });
  };
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
    await page.evaluate(() =>
      (globalThis as unknown as { document: { fonts: { ready: Promise<unknown> } } }).document.fonts.ready.then(() => undefined),
    );
    return { browser, page, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/**
 * ffmpeg 입력에 쓴다. ffmpeg 가 먼저 끝나면(오류, 또는 소리가 끝나 `-shortest` 로 멈춤) 관이 끊기는데, 그때는 쓰기를
 * 그만두고 종료 코드로 판단한다(`EPIPE` 를 던지지 않는다).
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

export async function renderFrames(job: FrameJob): Promise<FrameResult> {
  const { page, dispose } = await openPage(job.browserPath, job.html);
  const ffmpeg = Bun.spawn(
    [
      job.ffmpegPath,
      ...['-y', '-hide_banner', '-loglevel', 'error'],
      ...['-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', 'pipe:0'],
      ...['-i', job.audioPath],
      ...['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(FPS)],
      ...['-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-shortest', job.outPath],
    ],
    { stdin: 'pipe', stdout: 'ignore', stderr: 'pipe', env: cleanEnv() },
  );
  const stopFfmpeg = () => ffmpeg.kill();
  job.signal.addEventListener('abort', stopFfmpeg, { once: true });
  try {
    const overflow = await page.evaluate(() => (globalThis as unknown as { __fit: () => string[] }).__fit());
    const plan = framesToCapture(job.timeline, FPS);
    let last: Uint8Array | null = null;
    let captured = 0;
    for (let i = 0; i < plan.length; i++) {
      if (job.signal.aborted) {
        throw new Error('렌더링을 멈췄습니다.');
      }
      if (plan[i] === true || last === null) {
        const t = i / FPS;
        await page.evaluate((at) => (globalThis as unknown as { __seek: (t: number) => void }).__seek(at), t);
        last = await page.screenshot({ type: 'jpeg', quality: 92 });
        captured++;
      }
      await pipe(() => ffmpeg.stdin.write(last!));
      if (i % 30 === 0) {
        await pipe(() => ffmpeg.stdin.flush());
        job.onProgress?.(i / plan.length);
      }
    }
    await pipe(() => ffmpeg.stdin.end());
    if (job.posterPath !== null) {
      await page.evaluate((at) => (globalThis as unknown as { __seek: (t: number) => void }).__seek(at), job.timeline.cover.end - 0.5);
      await page.screenshot({ type: 'png', path: job.posterPath });
    }
    const code = await ffmpeg.exited;
    if (code !== 0) {
      const err = (await new Response(ffmpeg.stderr).text()).trim().split('\n').slice(-5).join('\n');
      throw new Error(`ffmpeg 가 영상을 만들지 못했습니다(종료 코드 ${code}): ${err}`);
    }
    job.onProgress?.(1);
    return { frames: plan.length, captured, overflow };
  } catch (error) {
    ffmpeg.kill();
    throw error;
  } finally {
    job.signal.removeEventListener('abort', stopFfmpeg);
    await dispose();
  }
}
