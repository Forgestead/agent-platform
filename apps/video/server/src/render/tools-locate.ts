import { existsSync } from 'node:fs';

import { chromium } from 'playwright-core';

/**
 * 렌더링에 쓰는 바깥 프로그램 찾기: 브라우저(장면 쪽 찍기)와 ffmpeg(영상 묶기).
 * 설정에 경로가 있으면 그것, 없으면 Playwright 가 받아 둔 Chromium, 그다음 설치된 Chrome 을 찾는다.
 */

const SYSTEM_BROWSERS: readonly string[] = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

/** 브라우저 실행 파일. 못 찾으면 null. */
export function findBrowser(configured: string | null, exists: (path: string) => boolean = existsSync): string | null {
  if (configured !== null) {
    return exists(configured) ? configured : null;
  }
  const managed = managedChromium();
  if (managed !== null && exists(managed)) {
    return managed;
  }
  return SYSTEM_BROWSERS.find((p) => exists(p)) ?? null;
}

function managedChromium(): string | null {
  try {
    return chromium.executablePath();
  } catch {
    return null;
  }
}

/** ffmpeg 실행 파일. 설정 값이 있으면 그것, 없으면 PATH 의 `ffmpeg`. 못 찾으면 null. */
export function findFfmpeg(configured: string | null): string | null {
  if (configured !== null) {
    return existsSync(configured) ? configured : null;
  }
  return Bun.which('ffmpeg');
}

export const BROWSER_MISSING =
  '영상을 만들 브라우저를 찾지 못했습니다. Google Chrome 을 설치하거나 `bunx playwright-core install chromium` 을 돌리거나, ' +
  '.env 의 VIDEO_AGENT_BROWSER 에 Chrome 실행 파일 경로를 적으세요.';

export const FFMPEG_MISSING =
  'ffmpeg 를 찾지 못했습니다. ffmpeg 를 설치하거나(macOS: brew install ffmpeg) .env 의 VIDEO_AGENT_FFMPEG 에 경로를 적으세요.';
