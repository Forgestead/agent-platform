/**
 * 실행기(`runner.ts`)에 넘기는 경로 꼴: 허용 목록의 경로 규칙과 샌드박스의 읽기 금지 자리.
 * 규칙과 실측은 `.claude/rules/claude-runner.md` 의 「권한 방식」·「샌드박스」.
 */

/** 작업 폴더(`cwd`) 안을 가리키는 권한 규칙의 경로. `/**` 도 같게 동작했다(Claude Code 2.1.346 실측). */
export const WORK_DIR_RULE = './**';

/**
 * 작업 폴더 안으로 묶는 파일 도구. Read, Glob, Grep(`dontAsk`)과 Write(`acceptEdits`)는 macOS, Claude Code 2.1.346 에서
 * 실측했다(research, video smoke). Edit 는 Write 와 같은 규칙 계열이라 넣었다(작업 폴더 밖 편집은 따로 재지 않았다).
 */
export const WORK_DIR_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'Edit', 'Write'];

/**
 * 파일 도구를 작업 폴더 안으로 묶은 허용 규칙. `inWorkDir('Read', 'Grep')` -> `['Read(./**)', 'Grep(./**)']`.
 *
 * 허용 목록에 도구 이름만 넣으면 작업 폴더 밖도 읽히고 써졌다(`dontAsk` 의 Read, Glob, Grep 과 `acceptEdits` 의 Write,
 * macOS, Claude Code 2.1.346 실측). `Tool(./**)` 는 작업 폴더 안만 허용하고 `../`, 밖의 절대 경로를 거부했다.
 * {@link WORK_DIR_TOOLS} 밖의 이름(`Bash`, `mcp__…`, 이미 규칙이 붙은 `Read(…)`)은 던진다.
 */
export function inWorkDir(...tools: string[]): string[] {
  return tools.map((tool) => {
    if (!WORK_DIR_TOOLS.includes(tool)) {
      throw new TypeError(`inWorkDir: '${tool}' 은 작업 폴더 경로 규칙을 쓰는 파일 도구(${WORK_DIR_TOOLS.join(', ')})가 아닙니다.`);
    }
    return `${tool}(${WORK_DIR_RULE})`;
  });
}

/**
 * 샌드박스 `filesystem.denyRead` 에 넣을 홈의 비밀 자리. 샌드박스는 기본으로 작업 폴더 밖 읽기를 막지 않는다
 * (research smoke 실측: denyRead 에 없는 밖 폴더의 파일을 셸의 `cat` 이 읽었다).
 *
 * 실행기가 모든 실행에 거는 `Read` 도구 금지 `SECRET_READS`(`denied-tools.ts`, 권한 규칙 `Read(~/…)`)와 같은 자리를
 * 같은 차례로 덮는다(`test/path-rules.test.ts`). 한쪽에 더하면 다른 쪽에도 더한다. git 의 XDG 자격 증명 자리
 * (`git credential-store` 가 `~/.git-credentials` 와 함께 읽는다), 세 제품의 플랫폼 알림 폴더 기본 자리
 * (`~/.forgestead`: 알림 파일의 토큰이 확인 호출에 답하는 증명의 열쇠다)는 0.1.3 에서 더했다.
 * research-agent 의 셸 금지가 이 목록을 가져다 쓴다. SDK 0.3.336 `sdk.d.ts` 는 denyRead 가 `Read(...)` 금지 권한 규칙과
 * 합쳐진다고 적지만, 실행기가 `disallowedTools` 로 넘기는 `Read(...)` 가 denyRead 로 합쳐지는지는 재지 않았다.
 * 경로 꼴은 샌드박스의 것이다: `~/` 는 홈 기준, `/` 는 절대 경로(권한 규칙의 `//`, `/` 와 다르다).
 * denyRead 의 `~/` 꼴 자리를 셸의 `cat` 이 읽지 못하는 것을 research smoke 에서 실측했다.
 */
export const HOME_SECRET_PATHS: readonly string[] = [
  '~/.ssh',
  '~/.config/gh',
  '~/.git-credentials',
  '~/.netrc',
  '~/.aws',
  '~/.claude/.credentials.json',
  '~/.npmrc',
  '~/.docker/config.json',
  '~/.gnupg',
  '~/.pypirc',
  '~/.config/git/credentials',
  '~/.forgestead',
];
