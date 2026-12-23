import { apiUrlPolicy, type GitHubConfig, webBase } from '../config/github.ts';

/** Basic 인증의 사용자 이름 자리(PAT 에서는 값이 쓰이지 않는다 — 비어 있지만 않으면 된다). */
const BASIC_USER = 'x-access-token';

/**
 * 모든 git 호출에 붙이는 실행 차단 설정(`-c` 는 저장소 설정보다 우선한다): 훅 경로를 비우고 fsmonitor·ssh 명령·credential helper 를 끈다.
 * `core.longpaths` 는 Windows 260자 제한 대응(깊은 경로 저장소).
 */
export const HARDENING: readonly string[] = [
  '-c',
  'core.longpaths=true',
  '-c',
  'core.hooksPath=/dev/null',
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.sshCommand=false',
  '-c',
  'credential.helper=',
];

/** diff·show 에 붙이는 외부 프로그램 차단(`diff.external`·textconv 설정이 실행되지 않게). */
export const DIFF_SAFE: readonly string[] = ['--no-ext-diff', '--no-textconv'];

/**
 * git 명령에 넣을 인증 환경변수. 토큰이 없거나 주소가 https 가 아니면 빈 객체. 키는 GitHub 호스트로 한정한다.
 * URL·설정 파일에는 토큰을 쓰지 않는다.
 */
export function authEnv(github: GitHubConfig | null | undefined): Record<string, string> {
  if (github == null || github.token === null || apiUrlPolicy(github) === 'INSECURE') {
    return {};
  }
  const basic = Buffer.from(`${BASIC_USER}:${github.token}`, 'utf8').toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${webBase(github)}/.extraheader`,
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}

export interface GitCommand {
  readonly cmd: string[];
  readonly env: Record<string, string>;
}
