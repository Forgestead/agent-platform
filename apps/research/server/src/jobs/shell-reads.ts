import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';

import { HOME_SECRET_PATHS } from '@forgestead/agent-core/claude/path-rules.ts';
import { InputError } from '@forgestead/agent-core/platform/input-error.ts';

import { sharedClaudeTempDirs } from './run-temp.ts';

/**
 * 샌드박스 셸(대화의 「실행」, 실험 실행)이 읽을 수 있는 자리. 샌드박스는 기본으로 읽기를 막지 않는다. 셸이 읽은 것은
 * 프로젝트 폴더나 대화 기록에 남아, 웹이 있는 작업(같은 세션의 다음 「웹」 차례, 검색)이 내보낼 수 있다. 그래서 홈 전체를
 * 막고, 「웹」이 `Read` 로 이미 읽을 수 있는 프로젝트 폴더와 비밀이 없는 도구 자리만 다시 연다.
 *
 * 경로 꼴은 샌드박스 것이다: `~/` 는 홈 기준, `/` 는 절대 경로(권한 규칙의 `//`, `/` 와 다르다).
 */

/**
 * 홈의 비밀 자리 가운데 core `HOME_SECRET_PATHS` 에 없는 것. 홈 전체 금지와 겹치지만 정확한 경로로 적는다: 정확한 금지는
 * 그것을 품는 넓은 `allowRead`(도구 자리, 프로젝트 설정의 셸 읽기 경로) 안에서도 막힌 채다(Claude Code 문서, smoke 실측).
 * 프로젝트 설정의 셸 읽기 경로가 이 자리와 겹치면 받지 않는다({@link cleanShellReadPaths}).
 */
export const SHELL_EXTRA_SECRETS: readonly string[] = [
  // Claude Code: 다른 세션의 대화 기록, 계정 정보
  '~/.claude',
  '~/.claude.json',
  // git: XDG 자격 증명 저장 자리(`git credential-store` 가 `~/.git-credentials` 와 함께 읽는다)
  '~/.config/git/credentials',
  // 키체인, 키링
  '~/Library/Keychains',
  '~/.local/share/keyrings',
  // 도구 자격 증명: Hugging Face, cargo, uv, Julia 패키지 서버, Bun, Yarn
  '~/.cache/huggingface/token',
  '~/.huggingface/token',
  '~/.cargo/credentials',
  '~/.cargo/credentials.toml',
  '~/.local/share/uv/credentials',
  '~/.julia/servers',
  '~/.bunfig.toml',
  '~/.yarnrc.yml',
  // 클라우드, 빌드, 데이터베이스
  '~/.kube',
  '~/.config/gcloud',
  '~/.azure',
  '~/.m2/settings.xml',
  '~/.gradle/gradle.properties',
  '~/.terraform.d/credentials.tfrc.json',
  '~/.pgpass',
  '~/.my.cnf',
  // 세 제품(Dev, Research, Video Agent)의 플랫폼 알림 폴더 기본 자리. 알림에는 「내 알림인지」 확인하는 토큰이 든다
  '~/.forgestead',
];

/** 홈의 비밀 자리 전부(core 의 것과 위의 것). 셸 읽기 경로를 검사할 때 쓴다. */
export const SHELL_SECRET_PATHS: readonly string[] = [...HOME_SECRET_PATHS, ...SHELL_EXTRA_SECRETS];

/**
 * 셸이 읽지 못하게 할 자리(`filesystem.denyRead`): 홈 전체(`~/`), 홈의 비밀 자리({@link SHELL_SECRET_PATHS}), Claude Code
 * 공용 임시 폴더(`/tmp/claude-<uid>`, `/private/tmp/claude-<uid>`: 다른 세션의 작업 출력, scratchpad). 셸의 `$TMPDIR` 은
 * 그 실행만의 폴더(`/tmp/ra-XXXXXX`, `run-temp.ts`)라 겹치지 않는다.
 */
export const SANDBOX_DENY_READ: readonly string[] = ['~/', ...SHELL_SECRET_PATHS, ...sharedClaudeTempDirs()];

/**
 * 홈을 막은 뒤에도 셸이 읽어야 하는 도구 자리(`allowRead`). 비밀이 없는 자리만, 넓은 상위 폴더 없이 둔다 — 예:
 * `~/.local` 전체가 아니라 `bin`, `lib`(`~/.local/share` 에 키링), `~/.cache` 전체가 아니라 그 도구의 캐시
 * (`~/.cache/huggingface/token`). 없는 경로가 있어도 된다(smoke `chatrun` 실측). 그 밖의 자리는 프로젝트 설정의 「셸이 더
 * 읽을 홈 경로」로 더한다.
 *
 * git 설정(`~/.gitconfig`, `~/.config/git`)은 열지 않는다. 토큰이 들 수 있어서다. 셸의 git 은 서버가 만든 작은 설정을
 * 읽는다(`shell-git.ts`).
 */
export const SHELL_HOME_READS: readonly string[] = [
  // 파이썬: pyenv, conda, `pip install --user`·pipx·uv 의 실행 파일과 패키지, uv 가 받은 파이썬, macOS 사용자 site, 캐시
  '~/.pyenv',
  '~/.conda',
  '~/miniconda3',
  '~/anaconda3',
  '~/miniforge3',
  '~/.local/bin',
  '~/.local/lib',
  '~/.local/share/uv',
  '~/.local/share/pipx',
  '~/.local/pipx',
  '~/Library/Python',
  '~/.cache/pip',
  '~/.cache/uv',
  // 모델과 데이터 캐시
  '~/.cache/huggingface/hub',
  '~/.cache/torch',
  // 다른 언어의 도구: Node(nvm), Bun, Rust, JVM(SDKMAN), Julia, R
  '~/.nvm',
  '~/.bun',
  '~/.cargo/bin',
  '~/.cargo/registry',
  '~/.rustup',
  '~/.sdkman',
  '~/.julia',
  '~/Library/R',
];

/**
 * 그 실행의 `allowRead`: 프로젝트 폴더, {@link SHELL_HOME_READS}, 프로젝트 설정의 셸 읽기 경로. 프로젝트 폴더는 등록한
 * 경로와 실제 경로를 둘 다 넣는다 — 등록한 경로에 심볼릭 링크가 끼어 있으면(예: `~/research -> /Volumes/data/research`)
 * 셸이 보는 실제 경로가 달라, 한쪽만 열면 다른 쪽으로 읽을 때 막힌다.
 * 셸 읽기 경로 가운데 비밀 자리와 겹치는 것은 넣지 않는다. 비밀 자리 목록이 늘기 전에 저장된 값(예: `~/.forgestead`)이
 * 남아 있을 수 있어서다(저장할 때의 검사는 {@link cleanShellReadPaths}).
 */
export function sandboxAllowRead(root: string, extra: readonly string[] = []): string[] {
  const reads = extra.filter((p) => !SHELL_SECRET_PATHS.some((s) => overlaps(p, s)));
  return [...new Set([...projectRoots(root), ...SHELL_HOME_READS, ...reads])];
}

/** 등록한 경로와(다르면) 실제 경로. 폴더가 없어 실제 경로를 못 구하면 등록한 경로만. 샌드박스 쓰기 금지도 쓴다. */
export function projectRoots(root: string): string[] {
  let real = root;
  try {
    real = realpathSync(root);
  } catch {
    // 폴더가 없으면 실행이 어차피 실패한다(requireFolder)
  }
  return real === root ? [root] : [root, real];
}

const GLOB = /[*?[\]{}]/;

/**
 * 프로젝트 설정의 「셸이 더 읽을 홈 경로」를 고른다: `~/…` 꼴(홈 아래 절대 경로는 `~/` 꼴로 바꾼다), 홈 자체, `.`, `..`,
 * glob 문자는 받지 않는다. 비밀 자리({@link SHELL_SECRET_PATHS})와 같거나, 그 안이거나, 그것을 품으면 받지 않는다(대소문자는
 * 가리지 않고 본다: macOS 는 같은 폴더다). 홈 밖은 이미 읽히므로 받지 않는다.
 *
 * @returns 겹치지 않게 다듬은 목록(넣은 차례)
 */
export function cleanShellReadPaths(paths: readonly string[], home: string = homedir()): string[] {
  const out: string[] = [];
  for (const raw of paths) {
    const text = raw.trim();
    if (text === '') {
      continue;
    }
    const path = homeForm(text, home);
    if (path === null) {
      throw new InputError(`홈 아래 경로만 넣습니다(예: ~/datasets). 홈 밖은 이미 읽힙니다: ${text}`);
    }
    const parts = path.slice(2).split('/');
    if (path === '~/' || parts.some((p) => p === '' || p === '.' || p === '..') || GLOB.test(path)) {
      throw new InputError(`쓸 수 없는 경로입니다(홈 자체, ., .., glob 문자는 안 됩니다): ${text}`);
    }
    const secret = SHELL_SECRET_PATHS.find((s) => overlaps(path, s));
    if (secret !== undefined) {
      throw new InputError(`비밀 자리(${secret})와 겹쳐 셸에 열 수 없습니다: ${text}`);
    }
    if (!out.includes(path)) {
      out.push(path);
    }
  }
  return out;
}

/** `~/a/b` 꼴로(끝의 `/` 는 뗀다). 홈 아래가 아니면 null. */
function homeForm(text: string, home: string): string | null {
  const trimmed = text.length > 1 ? text.replace(/\/+$/, '') : text;
  if (trimmed === '~') {
    return '~/';
  }
  if (trimmed.startsWith('~/')) {
    return trimmed;
  }
  if (trimmed === home) {
    return '~/';
  }
  if (trimmed.startsWith(`${home}/`)) {
    return `~/${trimmed.slice(home.length + 1)}`;
  }
  return null;
}

/** 두 `~/` 경로가 같거나 한쪽이 다른 쪽을 품는다(대소문자 무시). */
function overlaps(a: string, b: string): boolean {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}
