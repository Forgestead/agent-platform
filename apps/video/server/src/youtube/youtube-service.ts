import { log } from '@forgestead/agent-core/log.ts';
import { eq } from 'drizzle-orm';

import type { VideoStats, YouTubeStatus } from '../api/lecture.ts';
import type { AppConfig, YouTubeConfig } from '../config/config.ts';
import type { VideoDatabase } from '../db/open.ts';
import { type EpisodeRow, setting, youtubeAccount, type YouTubeAccountRow, youtubePlaylist } from '../db/schema.ts';
import type { RecordEvents } from '../events/record-events.ts';
import type { Publication } from '../lecture/episode-records.ts';
import { TransitionError } from '../stage/machine.ts';
import { authUrl, exchangeCode, type FetchLike, GoogleAuthError, makePkce, makeState, refreshAccess } from './google-oauth.ts';
import { type AccessTokens, type VideoAnalytics, YouTubeApiError, YouTubeClient } from './youtube-client.ts';

/** 연결 단추를 누른 뒤 Google 화면에서 돌아오기까지 기다리는 시간. */
export const CONNECT_TTL_MS = 10 * 60 * 1000;

/** `.env` 에 OAuth 클라이언트가 없을 때의 안내. */
export const YOUTUBE_NOT_CONFIGURED = '유튜브 OAuth 클라이언트가 없습니다. 설정 화면에 OAuth 클라이언트 ID와 보안 비밀을 넣으세요.';
export const YOUTUBE_NOT_CONNECTED = '유튜브를 아직 연결하지 않았습니다. 화면에서 「유튜브 연결」을 누르세요.';

export interface YouTubeDeps {
  readonly db: VideoDatabase['db'];
  readonly config: AppConfig;
  /** 지금 OAuth 클라이언트(화면 설정이 먼저, 없으면 `.env`). */
  readonly client: () => YouTubeConfig | null;
  readonly fetch: FetchLike;
  /** 연결이 바뀐 것을 화면에 알린다. */
  readonly records: RecordEvents;
}

/** 쓰던 연결을 Google 이 끊었다는 표시(`setting` 표). 다시 뜬 뒤에도 남는다. */
const LOST_KEY = 'youtube.lost';

interface Pending {
  readonly verifier: string;
  readonly at: number;
}

/**
 * 유튜브 연결(OAuth)과 계정 단위의 일: 재생목록 찾기, 만들기와 통계. 새로 고침 토큰은 DB 한 행에만 두고, 접근
 * 토큰은 메모리에만 둔다. 영상 올리기 순서는 작업 처리기(`youtube-handlers.ts`)가 정한다.
 */
export class YouTubeService {
  private readonly pending = new Map<string, Pending>();
  private access: { token: string; expiresAt: number } | null = null;
  private checking: Promise<void> | null = null;

  constructor(private readonly deps: YouTubeDeps) {}

  /** 루프백 받기 주소. 서버가 실제로 연 포트다(Google 데스크톱 클라이언트는 루프백의 아무 포트나 받는다). */
  redirectUri(): string {
    return `http://127.0.0.1:${this.deps.config.port}/api/youtube/callback`;
  }

  status(): YouTubeStatus {
    const row = this.account();
    return {
      configured: this.deps.client() !== null,
      connected: row !== null,
      lost: row === null && this.lost(),
      channelId: row?.channelId ?? null,
      channelTitle: row?.channelTitle ?? null,
    };
  }

  connected(): boolean {
    return this.deps.client() !== null && this.account() !== null;
  }

  /**
   * 연결이 아직 되는지 본다. 접근 토큰이 살아 있으면 묻지 않으므로 한 시간에 한 번쯤만 Google 을 부른다. 끊겼으면 `tokens` 가
   * 연결을 지우고 알린다. 인터넷이 안 되는 것 같은 다른 실패는 연결을 그대로 둔다.
   */
  check(): Promise<void> {
    if (!this.connected()) {
      return Promise.resolve();
    }
    this.checking ??= this.tokens()
      .get()
      .then(
        () => undefined,
        (err: unknown) => log.warn(`유튜브 연결을 확인하지 못했습니다: ${err instanceof Error ? err.message : String(err)}`),
      )
      .finally(() => {
        this.checking = null;
      });
    return this.checking;
  }

  /** 연결을 시작한다: Google 동의 화면 주소. */
  startConnect(now = Date.now()): string {
    const client = this.client_();
    for (const [state, p] of this.pending) {
      if (now - p.at > CONNECT_TTL_MS) {
        this.pending.delete(state);
      }
    }
    const pkce = makePkce();
    const state = makeState();
    this.pending.set(state, { verifier: pkce.verifier, at: now });
    return authUrl(client, this.redirectUri(), state, pkce.challenge);
  }

  /** Google 이 돌려준 코드로 토큰을 받고 채널을 확인해 저장한다. 모르는(또는 지난) state 는 거절한다. */
  async finishConnect(code: string, state: string, now = Date.now()): Promise<YouTubeStatus> {
    const client = this.client_();
    const p = this.pending.get(state);
    this.pending.delete(state);
    if (p === undefined || now - p.at > CONNECT_TTL_MS) {
      throw new TransitionError('연결 요청이 없거나 시간이 지났습니다. 화면에서 다시 「유튜브 연결」을 누르세요.');
    }
    const tokens = await exchangeCode(client, code, p.verifier, this.redirectUri(), this.deps.fetch);
    if (tokens.refreshToken === null) {
      throw new TransitionError('Google이 새로 수정됨 토큰을 주지 않았습니다. Google 계정 설정에서 앱 권한을 삭제하고 다시 연결하세요.');
    }
    this.access = { token: tokens.accessToken, expiresAt: tokens.expiresAt };
    const channel = await new YouTubeClient(this.fixedToken(tokens.accessToken), this.deps.fetch).myChannel();
    const values = { id: 1, channelId: channel.id, channelTitle: channel.title, refreshToken: tokens.refreshToken };
    this.deps.db
      .insert(youtubeAccount)
      .values(values)
      .onConflictDoUpdate({ target: youtubeAccount.id, set: { ...values, connectedAt: new Date(now) } })
      .run();
    this.changed(false);
    log.info(`유튜브 채널을 연결했습니다: ${channel.title}`);
    return this.status();
  }

  /** 연결을 끊는다. Google 쪽 권한 취소는 한 번 시도만 한다(실패해도 이 PC 에서는 지운다). */
  async disconnect(): Promise<void> {
    const row = this.account();
    this.deps.db.delete(youtubeAccount).run();
    this.access = null;
    this.changed(false);
    if (row !== null) {
      try {
        await this.deps.fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: row.refreshToken }).toString(),
        });
      } catch {
        log.warn('Google 쪽 유튜브 권한 취소를 하지 못했습니다(이 PC의 연결은 삭제했습니다).');
      }
    }
  }

  /** OAuth 클라이언트가 바뀌었다: 옛 클라이언트로 받은 연결은 쓸 수 없어 지운다. */
  forgetAccount(): void {
    this.deps.db.delete(youtubeAccount).run();
    this.access = null;
    this.pending.clear();
    this.changed(false);
  }

  /** API 호출기. 연결하지 않았으면 409. */
  api(): YouTubeClient {
    if (this.deps.client() === null) {
      throw new TransitionError(YOUTUBE_NOT_CONFIGURED);
    }
    if (this.account() === null) {
      throw new TransitionError(YOUTUBE_NOT_CONNECTED);
    }
    return new YouTubeClient(this.tokens(), this.deps.fetch);
  }

  /** 이 이름의 재생목록 id. 없으면 만든다. 이름을 바꿨는데 유튜브에 아직 못 적었으면 먼저 적는다. */
  async playlistFor(course: string, api = this.api()): Promise<string> {
    const row = this.deps.db.select().from(youtubePlaylist).where(eq(youtubePlaylist.course, course)).get();
    if (row !== undefined) {
      await this.writePlaylistName(row, api);
      return row.playlistId;
    }
    const id = await api.createPlaylist(course, playlistAbout(course));
    this.deps.db
      .insert(youtubePlaylist)
      .values({ course, playlistId: id })
      .onConflictDoUpdate({
        target: youtubePlaylist.course,
        set: { playlistId: id, title: null },
      })
      .run();
    return id;
  }

  /**
   * 재생목록 이름이 바뀌었다: 새로 만들지 않고 유튜브의 이름을 바꿔 주소를 지킨다. 옛 이름을 다른 프로젝트가 함께 쓰거나(`shared`) 새 이름의
   * 재생목록이 이미 있으면 그대로 둔다. 유튜브에 못 적었으면 이유를 돌려주고, 다음 업로드 때 다시 적는다.
   */
  async renamePlaylist(from: string, to: string, shared: boolean): Promise<string | null> {
    const { db } = this.deps;
    const find = (course: string) => db.select().from(youtubePlaylist).where(eq(youtubePlaylist.course, course)).get();
    const row = find(from);
    if (from === to || row === undefined || shared || find(to) !== undefined) {
      return null;
    }
    const moved = db
      .update(youtubePlaylist)
      .set({ course: to, title: row.title ?? from })
      .where(eq(youtubePlaylist.course, from))
      .returning()
      .get();
    try {
      await this.writePlaylistName(moved, this.api());
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }

  private async writePlaylistName(row: typeof youtubePlaylist.$inferSelect, api: YouTubeClient): Promise<void> {
    const old = row.title;
    if (old === null) {
      return;
    }
    if (old !== row.course) {
      // 이 플랫폼이 쓴 설명이면 이름을 함께 바꾸고, 사람이 고친 설명은 그대로 둔다
      const ours = [playlistAbout(old), `${old} 강의 영상 모음`];
      await api.renamePlaylist(row.playlistId, row.course, (about) => (ours.includes(about.trim()) ? playlistAbout(row.course) : about));
    }
    this.deps.db.update(youtubePlaylist).set({ title: null }).where(eq(youtubePlaylist.course, row.course)).run();
  }

  /** 재생목록 이름마다 만든 재생목록의 주소. */
  playlistUrls(): ReadonlyMap<string, string> {
    const rows = this.deps.db.select().from(youtubePlaylist).all();
    return new Map(rows.map((r) => [r.course, `https://www.youtube.com/playlist?list=${encodeURIComponent(r.playlistId)}`]));
  }

  /** 사람이 유튜브에서 재생목록을 지웠다: 다음에 새로 만들게 잊는다. */
  forgetPlaylist(course: string): void {
    this.deps.db.delete(youtubePlaylist).where(eq(youtubePlaylist.course, course)).run();
  }

  /**
   * 올린 편들의 통계. 조회수는 Data API, 시청 시간은 Analytics API(못 읽으면 null, 하루 이틀 늦다).
   * 공개 범위나 예약이 기록과 다르면(유튜브에서 바꿨거나 예약한 시각이 됐다) `onPublication` 으로 알린다.
   */
  async stats(
    rows: readonly EpisodeRow[],
    onPublication: (episodeId: number, now: Publication) => void = () => undefined,
    today = new Date(),
  ): Promise<VideoStats[]> {
    const uploaded = rows.filter((r): r is EpisodeRow & { youtubeId: string } => r.youtubeId !== null);
    if (uploaded.length === 0) {
      return [];
    }
    const api = this.api();
    const ids = uploaded.map((r) => r.youtubeId);
    const counts = new Map((await api.counts(ids)).map((c) => [c.id, c]));
    for (const r of uploaded) {
      const { privacy = null, publishAt = null } = counts.get(r.youtubeId) ?? {};
      if (privacy !== null && (privacy !== r.youtubePrivacy || publishAt?.getTime() !== r.publishAt?.getTime())) {
        onPublication(r.id, { privacy, publishAt });
      }
    }
    const analytics = await this.analytics(
      ids,
      uploaded.map((r) => r.uploadedAt),
      today,
    );
    return uploaded.map((r) => {
      const c = counts.get(r.youtubeId);
      const a = analytics.get(r.youtubeId);
      return {
        episodeId: r.id,
        videoId: r.youtubeId,
        views: c?.views ?? 0,
        likes: c?.likes ?? 0,
        watchMinutes: a?.watchMinutes ?? null,
        avgViewSec: a?.avgViewSec ?? null,
        avgViewPct: a?.avgViewPct ?? null,
        title: c?.title ?? null,
        found: c !== undefined,
      };
    });
  }

  /** 영상마다의 시청 시간(가장 먼저 올린 날부터 오늘까지). 읽지 못하면 빈 것으로 보고 조회수만 쓴다. */
  async analytics(
    ids: readonly string[],
    uploadedAt: readonly (Date | null)[],
    today = new Date(),
  ): Promise<ReadonlyMap<string, VideoAnalytics>> {
    if (ids.length === 0) {
      return new Map();
    }
    const first = uploadedAt.reduce((m, at) => Math.min(m, (at ?? today).getTime()), today.getTime());
    try {
      const rows = await this.api().analytics(ids, isoDate(new Date(first)), isoDate(today));
      return new Map(rows.map((a) => [a.id, a]));
    } catch (err) {
      if (!(err instanceof YouTubeApiError)) {
        throw err;
      }
      log.warn(`유튜브 분석을 불러오지 못했습니다: ${err.message}`);
      return new Map();
    }
  }

  private lost(): boolean {
    return this.deps.db.select().from(setting).where(eq(setting.key, LOST_KEY)).get() !== undefined;
  }

  /** 연결이 바뀌었다. `lost` 면 Google 이 끊은 것이다. */
  private changed(lost: boolean): void {
    if (lost) {
      this.deps.db.insert(setting).values({ key: LOST_KEY, value: '1' }).onConflictDoNothing().run();
    } else {
      this.deps.db.delete(setting).where(eq(setting.key, LOST_KEY)).run();
    }
    this.deps.records.publish({ projectId: 0, what: 'youtube' });
  }

  private account(): YouTubeAccountRow | null {
    return this.deps.db.select().from(youtubeAccount).where(eq(youtubeAccount.id, 1)).get() ?? null;
  }

  private client_(): YouTubeConfig {
    const client = this.deps.client();
    if (client === null) {
      throw new TransitionError(YOUTUBE_NOT_CONFIGURED);
    }
    return client;
  }

  private fixedToken(token: string): AccessTokens {
    return { get: () => Promise.resolve(token), invalidate: () => undefined };
  }

  /** 접근 토큰: 만료 1분 전까지 다시 쓰고, 그 뒤나 401 뒤에는 새로 고침 토큰으로 받는다. 권한이 취소됐으면 연결을 지운다. */
  private tokens(): AccessTokens {
    return {
      get: async () => {
        if (this.access !== null && this.access.expiresAt - 60_000 > Date.now()) {
          return this.access.token;
        }
        const row = this.account();
        if (row === null) {
          throw new TransitionError(YOUTUBE_NOT_CONNECTED);
        }
        try {
          const t = await refreshAccess(this.client_(), row.refreshToken, this.deps.fetch);
          this.access = { token: t.accessToken, expiresAt: t.expiresAt };
          return t.accessToken;
        } catch (err) {
          if (err instanceof GoogleAuthError && err.revoked) {
            this.deps.db.delete(youtubeAccount).run();
            this.access = null;
            this.changed(true);
          }
          throw err;
        }
      },
      invalidate: () => {
        this.access = null;
      },
    };
  }
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

const playlistAbout = (name: string) => `${name} 영상 모음`;
