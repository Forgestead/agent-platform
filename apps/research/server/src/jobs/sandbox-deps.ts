import { SandboxUnavailableError } from '@forgestead/agent-core/claude/types.ts';

/**
 * 샌드박스를 띄울 수 있는지. Claude Code 샌드박스는 macOS 에서 OS 기본 기능(Seatbelt)을 쓰고, Linux 에서는 bubblewrap(`bwrap`)
 * 과 `socat` 이 있어야 한다(Claude Code 문서 「sandboxing」). 없으면 샌드박스 작업(대화의 「실행」, 실험 실행)은
 * `failIfUnavailable` 로 실패하므로, 미리 보고 막고 이유를 보인다.
 *
 * 도구가 있어도 못 뜨는 경우가 있다(예: Ubuntu 의 AppArmor 가 사용자 네임스페이스를 막을 때). 그때는 실행이 실패하고
 * {@link sandboxFailureHint} 가 안내를 붙인다.
 */

/** Linux 에서 샌드박스가 쓰는 실행 파일. */
export const LINUX_SANDBOX_TOOLS: readonly string[] = ['bwrap', 'socat'];

/** 설치 안내(데비안, 우분투 꼴). */
export const SANDBOX_INSTALL_HINT = 'sudo apt-get install bubblewrap socat';

/**
 * 이 PC 에 없는 샌드박스 도구. Linux 가 아니면 늘 빈 목록. 사람이 설치한 뒤 서버를 다시 띄우지 않아도 되게 부를 때마다
 * `PATH` 를 다시 본다.
 */
export function missingSandboxTools(platform: string = process.platform, which: (cmd: string) => string | null = Bun.which): string[] {
  if (platform !== 'linux') {
    return [];
  }
  return LINUX_SANDBOX_TOOLS.filter((t) => which(t) === null);
}

/**
 * Claude Code 가 샌드박스를 띄우지 못했을 때 내는 말(`sandbox required but unavailable: …`, `… dependencies are missing`)과
 * core 가 까닭을 못 받았을 때 쓰는 이름(`sandbox_required_unavailable`). core 는 이때 `SandboxUnavailableError` 를 던진다.
 */
const UNAVAILABLE =
  /sandbox[ _]required[ _]but[ _]unavailable|sandbox_required_unavailable|sandbox is enabled but (?:dependencies are missing|cannot start here|has to be set up again)/i;

/**
 * 샌드박스 작업이 샌드박스를 띄우지 못해 실패했으면 사람이 할 일을 붙인 오류, 아니면 null. 원래 말도 끝에 남긴다.
 *
 * @param chat 대화의 「실행」이면 true(「웹」으로 보내라는 안내를 더한다)
 */
export function sandboxFailureHint(error: unknown, chat: boolean): Error | null {
  const message = error instanceof Error ? error.message : String(error);
  if (!(error instanceof SandboxUnavailableError) && !UNAVAILABLE.test(message)) {
    return null;
  }
  const what = chat ? '셸 명령을 돌리지 않았습니다. 「웹」으로 보내거나,' : '실험을 돌리지 않았습니다.';
  return new Error(
    `샌드박스를 띄우지 못해 ${what} Linux 면 bubblewrap, socat 을 설치하세요(${SANDBOX_INSTALL_HINT}). Ubuntu 에서 AppArmor 가 막으면 README 의 「Linux 준비물」을 보세요. Claude Code: ${message}`,
  );
}
