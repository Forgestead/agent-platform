import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * 샌드박스 셸의 git 이 읽는 전역 설정. 셸은 홈을 읽지 못하고(`denyRead ~/`), `~/.gitconfig` 를 다시 열지도 않는다 — 셸이 읽은
 * 것은 대화 기록에 남아 다음 「웹」 차례가 내보낼 수 있는데, `~/.gitconfig` 에는 `http.extraheader` 토큰이나
 * `url.<토큰>@github.com.insteadOf` 가 들 수 있다. 그래서 서버가 호스트에서 사용자 이름과 메일만 읽어 그 실행의 임시 폴더에
 * 작은 설정 파일을 만들고 `GIT_CONFIG_GLOBAL` 로 넘긴다. 홈을 읽지 못한 git 은 EPERM 으로 멈추므로(실측) 이 길이 필요하다.
 *
 * `GIT_CONFIG_GLOBAL` 을 주면 git 은 `~/.gitconfig` 와 `~/.config/git/config` 를 읽지 않는다. 같은 XDG 자리의 `ignore`,
 * `attributes` 는 따로 읽으려다 EPERM 경고를 내므로(sandbox-exec 실측, exit 0) `core.excludesFile`,
 * `core.attributesFile` 을 임시 폴더 안(없는 파일)으로 돌린다. `includeIf`, `include` 는 따라가지 않는다.
 */
export const GIT_CONFIG_ENV = 'GIT_CONFIG_GLOBAL';

/** 그 실행의 git 전역 설정 파일 자리. */
export function runGitConfigPath(tempDir: string): string {
  return join(tempDir, 'gitconfig');
}

export interface GitIdentity {
  readonly name: string | null;
  readonly email: string | null;
}

/** 호스트의 git 전역 사용자 이름과 메일(셸 밖, 프로젝트 폴더 밖에서 읽는다). git 이 없거나 값이 없으면 null. */
export function hostGitIdentity(): GitIdentity {
  return { name: gitGlobal('user.name'), email: gitGlobal('user.email') };
}

function gitGlobal(key: string): string | null {
  const r = spawnSync('git', ['config', '--global', '--includes', '--get', key], { cwd: tmpdir(), encoding: 'utf8', timeout: 5000 });
  if (r.error !== undefined || r.status !== 0) {
    return null;
  }
  const value = r.stdout.trim();
  return value === '' ? null : value;
}

/** 설정 파일 내용: 값이 있는 사용자 칸과 XDG 자리를 돌리는 두 줄. */
export function renderGitConfig(identity: GitIdentity, tempDir: string): string {
  const user = [
    ...(identity.name === null ? [] : [`\tname = ${quote(identity.name)}`]),
    ...(identity.email === null ? [] : [`\temail = ${quote(identity.email)}`]),
  ];
  return [
    ...(user.length === 0 ? [] : ['[user]', ...user]),
    '[core]',
    `\texcludesFile = ${quote(join(tempDir, 'gitignore'))}`,
    `\tattributesFile = ${quote(join(tempDir, 'gitattributes'))}`,
    '',
  ].join('\n');
}

/** git 설정 값 따옴표: 줄바꿈은 빈칸으로, `\` 와 `"` 는 이스케이프. */
function quote(value: string): string {
  return `"${value
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')}"`;
}

/** 그 실행의 임시 폴더에 설정 파일을 쓴다. */
export function writeRunGitConfig(tempDir: string, identity: GitIdentity): void {
  writeFileSync(runGitConfigPath(tempDir), renderGitConfig(identity, tempDir), { mode: 0o644 });
}
