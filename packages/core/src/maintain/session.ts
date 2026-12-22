import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { inWorkDir } from '../claude/path-rules.ts';
import { isWindows } from '../platform/os.ts';

/**
 * 「플랫폼 관리」 세션의 도구와 시스템 프롬프트. dev-agent `config/maintain.ts`, `agent/claude/tools.ts`, `maintain/prompts.ts` 를
 * 두 제품에 맞게 옮겼다. dev 와 다른 점:
 * - 설정을 싣지 않는다(실행기 기본 `isolated`). 저장소의 CLAUDE.md 는 프롬프트에 넣는다. 사용자 설정의 허용 규칙이 섞이지 않는다.
 * - 로컬 API 는 읽기(`curl -s <주소>` 하나)만 된다. 옵션을 붙인 curl 은 막는다.
 * - `grep`, `head` 같은 읽기 명령을 허용 목록에 적지 않는다. 작업 폴더 안이면 Claude Code 가 스스로 허용한다(dev 실측).
 * - 웹 도구를 막는다(셸이 있는 실행에 웹을 두지 않는다).
 */

/**
 * 묻지 않고 돌리는 확인 명령(저장소 루트 기준, 뒤에 인자를 붙일 수 있다).
 * `--no-env-file` 을 붙인 꼴만 허용한다: `bun --cwd server …` 를 통째로 열면 `.env` 를 읽은 Bun 으로 토큰이 세션에 들어온다(dev 실측).
 */
export const CHECK_COMMANDS: readonly string[] = [
  'bun test --no-env-file --cwd server',
  'bun run --no-env-file --cwd server typecheck',
  'bun run --no-env-file --cwd server lint',
  'bun run --no-env-file --cwd server format',
  'bun run --no-env-file --cwd server product:check',
  'bun run --no-env-file --cwd server db:generate',
  'bun test --no-env-file --cwd web',
  'bun run --no-env-file --cwd web typecheck',
  'bun run --no-env-file --cwd web lint',
  'bun run --no-env-file --cwd web format',
  'bun run --no-env-file --cwd web build',
];

const GIT_COMMANDS = ['status', 'diff', 'log', 'show', 'blame', 'add', 'commit', 'restore', 'stash', 'branch', 'switch', 'mv', 'rm'];

/** 묻지 않고 쓸 도구. 여기 없는 명령은 거부된다(물어볼 사람이 없다). */
export function maintainTools(port: number): string[] {
  return [
    ...inWorkDir('Read', 'Glob', 'Grep', 'Edit', 'Write'),
    ...GIT_COMMANDS.map((c) => `Bash(git ${c}:*)`),
    ...CHECK_COMMANDS.map((c) => `Bash(${c}:*)`),
    `Bash(curl -s http://127.0.0.1:${port}/api/*)`,
  ];
}

/** 실행기의 기본 금지(`git push`, `.env`, 홈의 비밀 자리, 에이전트 도구)에 더하는 것. */
export const MAINTAIN_DENIED: readonly string[] = [
  'WebFetch',
  'WebSearch',
  // `curl -s <주소>` 하나만 남긴다: 옵션(-X, -d, -o)이나 둘째 주소(file://)를 붙이면 막힌다
  'Bash(curl * * *)',
  'Bash(curl *file:*)',
  // 읽기 전용 git 으로 저장소와 무관한 파일을 읽거나 쓰는 꼴(dev PR 46)
  'Bash(git diff --no-index:*)',
  'Bash(git diff * --no-index*)',
  'Bash(git diff */dev/null*)',
  'Bash(git blame *--contents*)',
  'Bash(git diff *--output*)',
  'Bash(git log *--output*)',
  'Bash(git show *--output*)',
  // 나중에 사람이 저절로 돌리게 되는 자리와, PR 에 보이지 않는 설정
  'Edit(**/.git/**)',
  'Edit(**/.claude/settings.local.json)',
  // 제품 데이터(DB 에 연결 정보가 들 수 있다)
  'Read(**/*.db)',
];

/** CLAUDE.md 를 이만큼까지 프롬프트에 넣는다. 넘으면 자르고 직접 읽으라고 적는다. */
const MAX_GUIDE_CHARS = 40_000;

/** 저장소의 작업 규칙: CLAUDE.md 본문과 `.claude/rules/` 파일 목록. */
export function repoGuide(repo: string): string {
  let guide = '';
  try {
    guide = readFileSync(join(repo, 'CLAUDE.md'), 'utf8').trim();
  } catch {
    return '';
  }
  if (guide.length > MAX_GUIDE_CHARS) {
    guide = `${guide.slice(0, MAX_GUIDE_CHARS)}\n\n(길어서 잘랐습니다. 나머지는 CLAUDE.md 를 직접 읽으세요.)`;
  }
  let rules: string[] = [];
  try {
    rules = readdirSync(join(repo, '.claude', 'rules'))
      .filter((f) => f.endsWith('.md'))
      .sort();
  } catch {
    // 규칙 폴더가 없는 저장소
  }
  const list = rules.length === 0 ? '' : `\n\n주제별 규칙은 .claude/rules/ 에 있습니다. 관련된 파일을 먼저 읽으세요: ${rules.join(', ')}`;
  return `\n\n<CLAUDE.md>\n${guide}\n</CLAUDE.md>${list}`;
}

export interface PromptOptions {
  /** 제품 이름(예: `Research Agent`). */
  readonly appName: string;
  readonly repo: string;
  readonly port: number;
  readonly windows?: boolean;
}

export function maintainPrompt(o: PromptOptions): string {
  const api = `http://127.0.0.1:${o.port}`;
  const shell = (o.windows ?? isWindows()) ? ' PowerShell 도구는 없습니다.' : '';
  return [
    `당신은 ${o.appName} 플랫폼 자체를 유지보수하는 개발자입니다. 사용자는 화면의 「플랫폼 관리」 창에서 요청합니다.`,
    `작업 디렉터리(${o.repo.replaceAll('\\', '/')})가 이 플랫폼의 소스 저장소이고, 지금 떠 있는 플랫폼(${api})은 이 저장소의 server/ 를 실행한 것입니다.`,
    '저장소의 CLAUDE.md(아래에 붙였습니다)가 작업 규칙입니다. 그대로 따르세요.',
    '',
    '할 수 있는 일: 버그 확인과 수정, 기능 추가와 개선, 시험과 빌드, 커밋, 문서 갱신.',
    '',
    '이 세션의 약속:',
    '- 당신은 플랫폼의 자식 프로세스입니다. 플랫폼을 재시작하거나 끄지 마세요. 이 세션도 함께 끊깁니다. 고친 서버 코드는 플랫폼을 다시 띄워야 반영되고, 그것은 사용자가 합니다.',
    '- git push 는 막혀 있습니다. 커밋까지만 하고, 올리는 것은 사용자가 창 아래의 「푸시」 버튼으로 합니다. 기록을 고치는 명령(rebase, commit --amend, reset --hard)은 쓰지 마세요.',
    '- 커밋은 사용자가 요청했을 때 합니다. 요청이 없었다면 바꾼 내용을 요약하고 커밋할지 물어보세요. main 에 있으면 규칙에 맞는 작업 브랜치를 `git switch -c <이름>` 으로 만든 뒤 커밋합니다.',
    '- .env 와 *.db 는 읽지도 고치지도 마세요(토큰, 연결 정보). 설정 키는 README 와 .env.example 로 확인하고, 값을 바꿔야 하면 사용자에게 알려 주세요.',
    `- 코드를 고쳤으면 확인을 통과시킵니다. 쓸 수 있는 명령: ${CHECK_COMMANDS.map((c) => `\`${c}\``).join(', ')}. 화면을 고쳤으면 web 의 build 까지 돌립니다(떠 있는 플랫폼이 다음 요청부터 새 화면을 내줍니다). 못 고쳤으면 무엇이 실패하는지 그대로 알리세요.`,
    `- 명령은 저장소 루트에서 위의 꼴 그대로 실행합니다. \`cd … &&\` 를 붙이면 거부됩니다. 의존 패키지 설치와 실제 Claude 를 부르는 smoke 는 사용자가 합니다.${shell}`,
    `- 플랫폼 상태는 \`curl -s ${api}/api/system/status\` 처럼 읽기만 됩니다(옵션을 더 붙이면 거부됩니다). 로그는 서버를 띄운 폴더의 logs/ 에 있습니다.`,
    '- 임시 파일은 되도록 만들지 말고, 만들었으면 끝나기 전에 지우세요.',
    '',
    '답변: 채팅 창에 그대로 보입니다. 한국어로 짧게, 무엇을 확인했고 무엇을 바꿨는지(파일 경로)와 시험 결과를 적고, 마지막 줄에 사용자가 이어서 할 일(플랫폼 다시 띄우기, 「푸시」)을 적습니다. 요청이 모호하거나 되돌리기 어려운 일이면 먼저 물어보세요.',
  ]
    .join('\n')
    .concat(repoGuide(o.repo));
}
