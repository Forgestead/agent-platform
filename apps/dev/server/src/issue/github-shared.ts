import type { Json } from './github-http.ts';

/** GitHub 호출의 오류, 상한, 경로 조각, 응답 읽기. */

/** 실패 종류. */
export type GitHubErrorKind =
  /** 401: 토큰 무효·만료. */
  | 'UNAUTHORIZED'
  /** 403/404: 저장소가 토큰의 선택 범위 밖이거나 없음(조직 저장소 포함). */
  | 'NOT_ACCESSIBLE'
  /** 응답 한도(rate limit). */
  | 'RATE_LIMITED'
  /** 422 등 요청 자체가 거부됨(이미 있는 PR 등). */
  | 'REJECTED'
  /** 연결 실패·시간 초과. */
  | 'NETWORK'
  | 'OTHER';

/** GitHub REST 호출 실패. 글에는 상태 코드와 GitHub 오류 문구만 싣는다(토큰·헤더 없음). `status` 는 응답이 없으면 -1. */
export class GitHubError extends Error {
  constructor(
    readonly kind: GitHubErrorKind,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GitHubError';
  }
}

/**
 * 성공한 응답인가(2xx). 넘겨주는 응답(3xx)은 따라가지 않으므로 성공이 아니다 — 이름이 바뀐 저장소는 301 과 안내 본문을 주는데,
 * 그것을 결과로 읽으면 이슈 목록이 조용히 비고 코멘트·PR 이 만들어지지 않은 채 성공으로 남는다.
 */
export function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/** 상태 코드와 한도 헤더로 실패 종류를 가른다. 403 은 한도 소진(remaining=0, retry-after, 문구)이면 RATE_LIMITED. */
export function classify(status: number, remainingZero: boolean, retryAfter: boolean, message: string | null): GitHubErrorKind {
  const m = (message ?? '').toLowerCase();
  const limitText = m.includes('rate limit') || m.includes('abuse detection') || m.includes('secondary rate');
  if (status === 429 || (status === 403 && (remainingZero || retryAfter || limitText))) {
    return 'RATE_LIMITED';
  }
  switch (status) {
    case 401:
      return 'UNAUTHORIZED';
    case 403:
    case 404:
      return 'NOT_ACCESSIBLE';
    case 400:
    case 409:
    case 410:
    case 422:
      return 'REJECTED';
    default:
      return 'OTHER';
  }
}

export const MAX_PER_PAGE = 100;

/** 브랜치 규칙·워크플로 목록의 쪽 수 상한(쪽당 100개). */
export const MAX_LIST_PAGES = 10;

/** 토큰 만료일 응답 헤더(fine-grained PAT 일 때만 온다). */
export const EXPIRATION_HEADER = 'github-authentication-token-expiration';

/** 요청에 필요한 권한(거부된 응답에 온다 — 설치 점검이 빠진 권한 이름으로 쓴다). */
export const ACCEPTED_PERMISSIONS_HEADER = 'x-accepted-github-permissions';

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** `owner/repo` 형식만 받는다(경로 조작 방지). */
export function ownerRepo(repo: string | null | undefined): [string, string] {
  const text = (repo ?? '').trim();
  if (!REPO.test(text)) {
    throw new Error(`저장소는 owner/repo 형식이어야 합니다: ${repo}`);
  }
  const [owner, name] = text.split('/') as [string, string];
  for (const part of [owner, name]) {
    if (part === '.' || part === '..') {
      throw new Error(`저장소 이름에 '.'·'..' 은 쓸 수 없습니다: ${repo}`);
    }
  }
  return [owner, name];
}

/** 경로·질의에 넣을 값 하나. */
export function seg(value: string): string {
  return encodeURIComponent(value);
}

/**
 * 브랜치 이름을 REST 경로에 넣는다: `/` 는 그대로 두고 조각마다 인코딩한다(`release/1.0` → `release/1.0`).
 * GitHub 문서는 ref 를 `heads/<branch name>` 꼴로 경로에 그대로 쓰고(Git refs), 인코딩은 `#`·`&` 같은 특수 문자에만 말한다 —
 * `/` 를 `%2F` 로 바꾸라는 곳은 없다. 빈 조각·`.`·`..` 은 경로를 바꾸므로 받지 않는다(git 도 그런 브랜치 이름을 만들지 않는다).
 */
export function branchPath(branch: string): string {
  const parts = branch.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) {
    throw new GitHubError('OTHER', 0, `브랜치 이름이 올바르지 않습니다: ${branch}`);
  }
  return parts.map(seg).join('/');
}

export function issueNumber(n: number): string {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new Error(`이슈 번호가 올바르지 않습니다: ${n}`);
  }
  return String(n);
}

export function isRecord(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function records(v: unknown): Json[] {
  return Array.isArray(v) ? v.filter(isRecord) : [];
}

/** 필드 값을 글로. 없거나 null 이면 기본값(숫자·참거짓은 글로 바꾼다). */
export function text(n: unknown, field: string, fallback: string): string {
  if (!isRecord(n)) {
    return fallback;
  }
  const v = n[field];
  if (typeof v === 'string') {
    return v;
  }
  return typeof v === 'number' || typeof v === 'boolean' ? String(v) : fallback;
}
