import { existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { log } from '@forgestead/agent-core/log.ts';

/** Claude Code 가 사용자별 임시 폴더의 부모로 읽는 환경 변수(그 아래 `claude-<uid>` 를 만든다). */
export const CLAUDE_TMPDIR_ENV = 'CLAUDE_CODE_TMPDIR';

/**
 * 샌드박스 실행(`EXP_RUN`) 한 번에만 쓰는 임시 폴더를 만든다.
 *
 * 샌드박스는 작업 폴더 말고도 Claude Code 의 사용자별 임시 폴더에 쓰기를 열고 셸의 `$TMPDIR` 로 준다. 기본 자리
 * (`/tmp/claude-<uid>`)에는 이 PC 의 다른 Claude Code 세션 파일(작업 출력, scratchpad)도 있어, 실험 셸이 그것을 덮어쓸 수
 * 있었다(smoke `rules` 의 셸 쓰기 단계, Claude Code 2.1.346). 실행마다 이 폴더를 `CLAUDE_CODE_TMPDIR` 로 넘겨 그 자리를
 * 옮기고, 실행이 끝나면 지운다. 그 자리를 `denyWrite` 로 막으면 Claude Code 가 명령마다 쓰는 파일도 막혀 모든 명령이
 * 실패로 끝나서 이 방법을 쓴다. 경로가 길면 Claude Code 가 셸에 짧은 대체 `$TMPDIR` 을 주므로(문서) 짧은 `/tmp` 아래에 둔다.
 */
export function makeRunTempDir(base = '/tmp'): string {
  return realpathSync(mkdtempSync(join(base, 'ra-')));
}

/**
 * 실행이 끝난 뒤 지운다. 실패해도 작업 결과에 영향을 주지 않도록 던지지 않고 경고만 남긴다. 서버가 실행 중에 죽어 남은
 * 폴더는 다음 기동 때 {@link sweepStaleRunTempDirs} 가 치운다.
 */
export function removeRunTempDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (e) {
    log.warn(`실행의 임시 폴더를 지우지 못했습니다: ${dir} (${e instanceof Error ? e.message : String(e)})`);
  }
}

/** `mkdtempSync(join(base, 'ra-'))` 가 만드는 이름(뒤에 여섯 글자). 다른 프로그램의 `ra-…` 를 건드리지 않게 꼴을 좁힌다. */
const RUN_TEMP_NAME = /^ra-[A-Za-z0-9]{6}$/;

/**
 * 서버가 실행 도중 죽어 남은 실행의 임시 폴더를 치운다(기동 때 한 번). 지운 경로들을 돌려준다.
 *
 * - `base` 바로 아래의 `ra-XXXXXX` 꼴 폴더 가운데, 링크가 아니고 이 사용자 것이며 마지막으로 바뀐 지 `olderThanMs` 가 넘은
 *   것만 지운다. 같은 PC 에서 다른 홈으로 띄운 인스턴스의 실행이 쓰는 폴더를 지우지 않도록, 넘기는 값은 샌드박스 작업의
 *   가장 긴 상한보다 길게 준다(그보다 오래 도는 실행은 없다). 바뀐 시각(mtime)은 안에 파일이 생기면 늦춰질 뿐이라 안전한
 *   쪽으로만 어긋난다.
 * - 지우지 못한 것은 경고만 남기고 넘어간다(기동을 막지 않는다). uid 가 없는 OS(Windows)에서는 아무것도 하지 않는다
 *   (그곳에서는 샌드박스 작업을 돌리지 않는다).
 */
export function sweepStaleRunTempDirs(
  olderThanMs: number,
  base = '/tmp',
  now = Date.now(),
  uid: number | null = process.getuid?.() ?? null,
): string[] {
  if (uid === null) {
    return [];
  }
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    if (!RUN_TEMP_NAME.test(name)) {
      continue;
    }
    const dir = join(base, name);
    let st;
    try {
      st = lstatSync(dir);
    } catch {
      continue;
    }
    if (!st.isDirectory() || st.uid !== uid || now - st.mtimeMs <= olderThanMs) {
      continue;
    }
    removeRunTempDir(dir);
    if (!existsSync(dir)) {
      removed.push(dir);
    }
  }
  return removed;
}

/**
 * Claude Code 의 공용 사용자별 임시 폴더(`/tmp/claude-<uid>`, macOS 의 실제 경로 `/private/tmp/claude-<uid>` 도). 이 PC 의
 * 다른 Claude Code 세션 파일이 있어, 실험 셸이 읽지 못하게 샌드박스 `denyRead` 에 넣는다(`kinds.ts`). 실행의 임시 폴더
 * (`/tmp/ra-XXXXXX`)와 겹치지 않는다. uid 가 없는 OS(Windows)에서는 비운다(그곳에서는 실험을 돌리지 않는다).
 */
export function sharedClaudeTempDirs(uid: number | null = process.getuid?.() ?? null): string[] {
  return uid === null ? [] : [`/tmp/claude-${uid}`, `/private/tmp/claude-${uid}`];
}
