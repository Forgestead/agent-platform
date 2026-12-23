/** 폰에서 막을 요청. 무엇을 막을지는 플랫폼이 소개서로 정하고, 막는 일은 틀(허브)이 한다. */

export interface PhoneRules {
  /**
   * 막는 경로. 상태를 바꾸는 요청(GET, HEAD 가 아닌 것)에만 건다.
   * `/api/a` 는 그 경로만, 끝이 `/**` 인 `/api/a/**` 는 그 경로와 아래 모두다. `*` 는 조각 하나다.
   */
  readonly block: readonly string[];
  /** 막은 것 가운데 여는 경로. 같은 꼴이고 `block` 보다 먼저 본다. */
  readonly allow: readonly string[];
}

const PATTERN = /^\/api(?:\/(?:\*|[A-Za-z0-9_.~-]+))*(?:\/\*\*)?$/;

export function validPattern(pattern: string): boolean {
  return PATTERN.test(pattern) && !pattern.split('/').some((s) => s === '.' || s === '..');
}

function segments(path: string): string[] {
  return path.toLowerCase().replace(/\/+$/, '').split('/');
}

/** 대소문자와 끝의 `/` 는 가리지 않는다. 서버가 같은 경로로 받을 수 있어 막는 쪽으로 맞춘다. */
export function matches(pattern: string, path: string): boolean {
  const deep = pattern.endsWith('/**');
  const want = segments(deep ? pattern.slice(0, -3) : pattern);
  const have = segments(path);
  if (deep ? have.length < want.length : have.length !== want.length) {
    return false;
  }
  return want.every((s, i) => s === '*' || s === have[i]);
}

export function blockedOnPhone(rules: PhoneRules, method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') {
    return false;
  }
  return !rules.allow.some((p) => matches(p, path)) && rules.block.some((p) => matches(p, path));
}
