/**
 * 실행기(`runner.ts`)에 넘기는 경로 꼴: 허용 목록의 경로 규칙과 샌드박스의 읽기 금지 자리.
 * 규칙과 실측은 `.claude/rules/claude-runner.md` 의 「권한 방식」·「샌드박스」.
 */

/** 작업 폴더(`cwd`) 안을 가리키는 권한 규칙의 경로. `/**` 도 같게 동작했다(Claude Code 2.1.346 실측). */
export const WORK_DIR_RULE = './**';

/** 경로 규칙으로 작업 폴더 안에 묶이는 것을 실측한 파일 도구(Claude Code 2.1.346, research·video smoke). */
export const WORK_DIR_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep', 'Edit', 'Write'];

/**
 * 파일 도구를 작업 폴더 안으로 묶은 허용 규칙. `inWorkDir('Read', 'Grep')` -> `['Read(./**)', 'Grep(./**)']`.
 *
 * 허용 목록에 도구 이름만 넣으면 `dontAsk`, `acceptEdits` 모두 작업 폴더 밖도 읽고 쓴다(Claude Code 2.1.346 실측).
 * `Tool(./**)` 는 작업 폴더 안만 허용하고 `../`, 밖의 절대 경로를 거부한다.
 * 실측한 도구({@link WORK_DIR_TOOLS}) 밖의 이름(`Bash`, `mcp__…`, 이미 규칙이 붙은 `Read(…)`)은 던진다.
 */
export function inWorkDir(...tools: string[]): string[] {
  return tools.map((tool) => {
    if (!WORK_DIR_TOOLS.includes(tool)) {
      throw new TypeError(`inWorkDir: '${tool}' 은 경로 규칙을 실측한 파일 도구(${WORK_DIR_TOOLS.join(', ')})가 아닙니다.`);
    }
    return `${tool}(${WORK_DIR_RULE})`;
  });
}

/**
 * 샌드박스 `filesystem.denyRead` 에 넣을 홈의 비밀 자리. 샌드박스는 쓰기만 작업 폴더로 묶고 읽기는 막지 않는다 —
 * 셸이 `cat ~/.ssh/id_rsa` 하거나 작업 폴더로 복사하면 읽힌다(복사한 것은 `Read(./**)` 로도 읽힌다).
 *
 * 권한 규칙 `SECRET_READS`(`denied-tools.ts`, `Read` 도구만 막는다)와 같은 자리에 `~/.gnupg`, `~/.pypirc` 를 더했다
 * (research-agent `SANDBOX_DENY_READ` 와 같은 목록). 경로 꼴은 샌드박스의 것이다: `~/` 는 홈 기준, `/` 는 절대 경로
 * (권한 규칙의 `//`, `/` 와 다르다). `~/` 꼴로 셸의 `cat` 이 거부되는 것을 research smoke 에서 실측했다.
 * 목록에 없는 자리는 그대로 읽힌다.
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
];
