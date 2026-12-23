/**
 * 실행기(`runner.ts`)의 기본 도구 금지 목록. 요청의 금지(`disallowedTools`)와 합친다 — 금지가 허용·권한 방식보다 먼저다
 * (「바로 실행」에서도, dev 실측). dev `agent/claude/tools.ts` 의 규칙을 같은 꼴로 옮기고, 제품 공통으로 더 막을 것을 더했다.
 *
 * **사고 막기이지 보안 경계가 아니다.** 셸을 여는 실행은 샌드박스(`sandbox`)와 함께 쓴다.
 */

/**
 * `.env` 를 읽는 흔한 명령. `.env.example`·`env.template` 은 걸리지 않는다.
 * 파일 이름을 적지 않는 `grep -r`, 따옴표(`".env"`), glob(`.env*`)까지는 못 막는다.
 */
export const ENV_READ_COMMANDS: readonly string[] = ['cat', 'head', 'tail', 'less', 'more', 'grep', 'sort'];

/** `.env` 읽기 금지(dev `tools.ts` 와 같은 꼴). */
export const ENV_FILE_RULES: readonly string[] = [
  'Read(./.env)',
  'Read(**/.env)',
  'Read(//**/.env)',
  ...ENV_READ_COMMANDS.flatMap((command) => [`Bash(${command} *.env)`, `Bash(${command} *.env *)`]),
];

/**
 * 홈의 흔한 비밀 자리의 `Read` 금지(`~/` 는 Claude Code 권한 규칙에서 홈 기준 경로다). 폴더는 `/**` 로 안의 파일까지 막는다.
 * 샌드박스 읽기 금지 자리 `HOME_SECRET_PATHS`(`path-rules.ts`)와 같은 자리를 같은 차례로 덮는다(`test/path-rules.test.ts`).
 * 한쪽에 더하면 다른 쪽에도 더한다. 처음 여덟은 dev `REVIEW_SECRET_READS` 에서 왔다.
 * 목록에 없는 자리는 그대로 읽힌다. `FORGESTEAD_RUN_DIR` 로 옮긴 알림 폴더도 막지 않는다.
 */
export const SECRET_READS: readonly string[] = [
  'Read(~/.ssh/**)',
  'Read(~/.config/gh/**)',
  'Read(~/.git-credentials)',
  'Read(~/.netrc)',
  'Read(~/.aws/**)',
  'Read(~/.claude/.credentials.json)',
  'Read(~/.npmrc)',
  'Read(~/.docker/config.json)',
  'Read(~/.gnupg/**)',
  'Read(~/.pypirc)',
  // git 의 XDG 자격 증명 저장 자리(`git credential-store` 가 `~/.git-credentials` 와 함께 읽는다)
  'Read(~/.config/git/credentials)',
  // 세 제품의 플랫폼 알림 폴더. 알림의 토큰이 확인 호출 증명의 열쇠다(`platform/peer-proof.ts`)
  'Read(~/.forgestead/**)',
];

/**
 * 플랫폼 세션에서 쓸 일이 없는 도구(dev `OUT_OF_SCOPE_TOOLS`, Claude Code 2.1.336 의 도구 목록 기준).
 * 세션이 끝난 뒤에도 남는 것(예약·원격 실행), 밖으로 내보내는 것(알림·게시·공유), 작업 디렉터리를 옮기는 것(worktree),
 * 답할 사람이 없는 질문 창이다.
 */
export const OUT_OF_SCOPE_TOOLS: readonly string[] = [
  'CronCreate',
  'CronDelete',
  'CronList',
  'RemoteTrigger',
  'ScheduleWakeup',
  'PushNotification',
  'PublishPlugin',
  'ShareOnboardingGuide',
  'DesignSync',
  'EnterWorktree',
  'ExitWorktree',
  'AskUserQuestion',
];

/**
 * 서브·팀 에이전트 도구. 실행 한 번이 에이전트 여럿으로 불어나지 않게 막는다(`Workflow` 는 에이전트 여럿을 띄운다).
 * 환경변수(`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=0`)만으로는 팀 도구가 사라지지 않는다 — 도구 금지가 실제 효과다(dev 실측).
 */
export const AGENT_TOOLS: readonly string[] = ['Agent', 'Task', 'Workflow', 'SendMessage', 'TeamCreate', 'TeamDelete'];

/** 실행기가 언제나 금지하는 것. */
export const DEFAULT_DISALLOWED_TOOLS: readonly string[] = [
  // PowerShell: Bash 권한 패턴을 우회하는 도구(허용 목록에 없어도 실행된 dev 실측)
  'PowerShell',
  ...ENV_FILE_RULES,
  ...SECRET_READS,
  // 관리자 권한과 원격 저장소 쓰기는 사람이 한다
  'Bash(sudo:*)',
  'Bash(git push:*)',
  ...OUT_OF_SCOPE_TOOLS,
  ...AGENT_TOOLS,
];

/** 기본 금지에 요청의 금지를 더한다(같은 규칙은 한 번, 순서는 기본 먼저). */
export function mergeDisallowed(extra: readonly string[] | null | undefined): string[] {
  return [...new Set([...DEFAULT_DISALLOWED_TOOLS, ...(extra ?? [])])];
}
