import type { EnvMap } from '../config/env.ts';

/**
 * 자식 프로세스(Claude Code·git·검증 빌드·도구 버전 확인)가 앱의 비밀 환경변수를 물려받지 않게 한다.
 * 자식 프로세스를 띄우는 코드는 모두 환경을 {@link cleanEnv} 로 만든다(`test/child-env.test.ts` 가 확인한다).
 *
 * 앱이 자식에게 일부러 넣는 값(git 인증 헤더 `GIT_CONFIG_*`, 사용자 정의 MCP 의 `${ENV}` 값 등)은
 * 반드시 이 정리 뒤에 넣는다 — 그래야 남는다.
 *
 * 목록은 이름 규칙(`*_TOKEN` 등)이 아니라 설정 키 기준이다: `CLAUDE_CODE_OAUTH_TOKEN`·`NPM_TOKEN`
 * 처럼 자식이 정당하게 쓰는 변수까지 지우지 않으려고.
 * gh 가 읽는 `GH_TOKEN` 류는 앱이 아니라 사용자의 것이라 여기 두지 않는다 — 이슈 에이전트·질의 세션과 검증 명령에서만
 * 자격 차단(`platform/credential-block.ts`)이 지운다.
 *
 * 기본 목록은 dev 의 설정 키다. 다른 제품은 기동할 때 자기 비밀 설정 키를 {@link registerSecretKeys} 로 등록한다
 * (예: research 의 논문 API 키) — 등록한 뒤의 모든 {@link cleanEnv} 가 지운다. 한 번만 지울 이름은 `cleanEnv` 의 둘째 인자로.
 */
export const SECRET_KEYS: readonly string[] = [
  // DB_*·SPRING_DATASOURCE_*: 2.x 의 `.env` 나 환경에 값이 남아 있을 수 있어 그대로 지운다
  'DB_URL',
  'DB_USERNAME',
  'DB_PASSWORD',
  'SPRING_DATASOURCE_URL',
  'SPRING_DATASOURCE_USERNAME',
  'SPRING_DATASOURCE_PASSWORD',
  'GITHUB_TOKEN',
  'TELEGRAM_BOT_TOKEN',
  'GITLAB_TOKEN',
];

/** 기본 목록 + 제품이 등록한 이름(소문자). */
const SECRET_KEYS_LOWER = new Set(SECRET_KEYS.map((k) => k.toLowerCase()));
/** 제품이 등록한 이름(등록한 순서, 소문자 — {@link secretKeys} 가 기본 목록 뒤에 붙여 보인다). */
const registered: string[] = [];

/**
 * 제품의 비밀 설정 키를 등록한다(대소문자 무시, 앞뒤 공백·빈 이름은 무시, 같은 이름은 한 번).
 * 기동 때 한 번 부른다. 되돌리는 함수는 없다 — 비밀 목록은 줄지 않는다.
 */
export function registerSecretKeys(...names: string[]): void {
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (key !== '' && !SECRET_KEYS_LOWER.has(key)) {
      SECRET_KEYS_LOWER.add(key);
      registered.push(key);
    }
  }
}

/** 지금 지우는 이름 전부: 기본 목록 뒤에 등록한 이름(소문자). */
export function secretKeys(): readonly string[] {
  return [...SECRET_KEYS, ...registered];
}

/** 앱 비밀 변수 이름인지(대소문자 무시 — Windows 환경변수는 대소문자를 구분하지 않는다). */
export function isSecretKey(name: string | null | undefined): boolean {
  return name != null && SECRET_KEYS_LOWER.has(name.toLowerCase());
}

/**
 * 앱 비밀 변수를 뺀 새 환경(대소문자 변형 포함). 원래 객체는 건드리지 않는다.
 * `extra` 는 이번 정리에서만 더 지울 이름이다(대소문자 무시, 등록하지 않는다).
 */
export function cleanEnv(env: EnvMap = process.env, extra: readonly string[] = []): Record<string, string> {
  const more = new Set(extra.map((k) => k.trim().toLowerCase()));
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    // 실행 방식은 틀이 띄운 플랫폼 하나의 것이다. 그 자식이 물려받으면 감시자가 있는 줄 안다
    if (value !== undefined && key !== 'FORGESTEAD_RUN_MODE' && !isSecretKey(key) && !more.has(key.toLowerCase())) {
      out[key] = value;
    }
  }
  return out;
}
