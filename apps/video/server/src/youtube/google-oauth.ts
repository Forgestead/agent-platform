import { createHash, randomBytes } from 'node:crypto';

import type { YouTubeConfig } from '../config/config.ts';

/**
 * Google OAuth 2.0(데스크톱 앱, 루프백 받기와 PKCE). 사용자 본인의 Google Cloud 프로젝트 클라이언트로
 * 이 PC 의 서버(`http://127.0.0.1:<포트>/api/youtube/callback`)가 코드를 받는다.
 */
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

/**
 * 요청하는 권한. `youtube.force-ssl` 이 올리기, 자막, 썸네일, 재생목록, 고치기를 모두 덮는다(자막은 이 권한이 꼭
 * 있어야 한다). 설치형 앱은 나중에 권한을 더 받을 수 없어 처음에 모두 받는다.
 */
export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
] as const;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 토큰 교환, 새로 고침 실패. `revoked` 면 새로 고침 토큰이 더는 쓸 수 없다(다시 연결해야 한다). */
export class GoogleAuthError extends Error {
  constructor(
    message: string,
    readonly revoked: boolean,
  ) {
    super(message);
    this.name = 'GoogleAuthError';
  }
}

export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

export function makePkce(): Pkce {
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function makeState(): string {
  return randomBytes(24).toString('base64url');
}

export function authUrl(client: YouTubeConfig, redirectUri: string, state: string, challenge: string): string {
  const q = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: YOUTUBE_SCOPES.join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    // 이미 허락한 계정도 새로 고침 토큰을 다시 받게 한다
    prompt: 'consent',
  });
  return `${GOOGLE_AUTH_URL}?${q.toString()}`;
}

export interface TokenSet {
  readonly accessToken: string;
  /** 만료 시각(ms). */
  readonly expiresAt: number;
  /** 코드 교환에서만 온다. */
  readonly refreshToken: string | null;
}

export async function exchangeCode(
  client: YouTubeConfig,
  code: string,
  verifier: string,
  redirectUri: string,
  fetcher: FetchLike,
): Promise<TokenSet> {
  return tokenCall(
    {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code,
      code_verifier: verifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    },
    fetcher,
  );
}

export async function refreshAccess(client: YouTubeConfig, refreshToken: string, fetcher: FetchLike): Promise<TokenSet> {
  return tokenCall(
    {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    },
    fetcher,
  );
}

async function tokenCall(form: Record<string, string>, fetcher: FetchLike): Promise<TokenSet> {
  const res = await fetcher(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || typeof body.access_token !== 'string') {
    // 오류 글에 토큰, 코드, 보안 비밀을 싣지 않는다(Google 의 오류 이름과 설명만)
    const revoked = body.error === 'invalid_grant';
    const why = [body.error, body.error_description].filter(Boolean).join(': ') || `HTTP ${res.status}`;
    throw new GoogleAuthError(
      revoked ? `유튜브 연결이 끊겼습니다(${why}). 화면에서 다시 연결하세요.` : `Google 인증에 실패했습니다(${why}).`,
      revoked,
    );
  }
  return {
    accessToken: body.access_token,
    expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
    refreshToken: body.refresh_token ?? null,
  };
}
