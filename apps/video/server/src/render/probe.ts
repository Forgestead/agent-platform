import { cleanEnv } from '@forgestead/agent-core/platform/child-env.ts';

/** 파일 하나를 살피는 데 쓰는 시간의 상한. 망가진 파일에서 멈추지 않게 한다. */
const PROBE_TIMEOUT_MS = 60_000;

async function run(ffmpeg: string, args: readonly string[]): Promise<{ readonly ok: boolean; readonly log: string }> {
  const child = Bun.spawn([ffmpeg, '-hide_banner', '-nostdin', ...args], { stdout: 'ignore', stderr: 'pipe', env: cleanEnv() });
  const timer = setTimeout(() => child.kill(), PROBE_TIMEOUT_MS);
  try {
    const log = await new Response(child.stderr).text();
    return { ok: (await child.exited) === 0, log };
  } finally {
    clearTimeout(timer);
  }
}

/** 영상의 길이(초). 영상 화면이 없거나 길이를 알 수 없으면 null. */
export async function probeVideo(ffmpeg: string, path: string): Promise<number | null> {
  // 출력 파일이 없어 ffmpeg 는 늘 실패로 끝나지만, 그 전에 파일의 정보를 적는다(ffprobe 가 없는 설치도 있다)
  const { log } = await run(ffmpeg, ['-i', path]);
  return durationOf(log);
}

export function durationOf(log: string): number | null {
  const m = /Duration: (\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(log);
  if (m === null || !/Stream #.*: Video:/.test(log)) {
    return null;
  }
  const seconds = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return seconds > 0 ? seconds : null;
}

/** `at` 초의 화면을 그림으로 남긴다. 실패하면 false(썸네일만 없다). */
export async function writePoster(ffmpeg: string, path: string, at: number, out: string): Promise<boolean> {
  const { ok } = await run(ffmpeg, [
    '-y',
    '-loglevel',
    'error',
    '-ss',
    String(at),
    '-i',
    path,
    '-frames:v',
    '1',
    '-vf',
    'scale=1280:-2',
    out,
  ]);
  return ok;
}
