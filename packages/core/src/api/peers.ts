/**
 * 「떠 있는 플랫폼 찾기」의 모양 — `platform/peers.ts`, `http/peer-routes.ts` 와 제품의 화면(위 막대의 전환 메뉴)이 함께 쓴다.
 * 이 파일은 아무것도 가져오지 않는다(화면 묶음에 서버 코드가 딸려 가지 않게).
 */

/** 알려진 플랫폼 하나. `defaultPort` 는 표시용이다 — 찾을 때 이 포트를 추측해 부르지 않는다. */
export interface KnownPlatform {
  readonly id: string;
  /** 제품 이름(영문) */
  readonly name: string;
  /** 메뉴에 보일 짧은 이름 */
  readonly label: string;
  readonly defaultPort: number;
}

/** 알려진 플랫폼 표. 메뉴는 이 순서로 보인다. */
export const PLATFORMS = [
  { id: 'dev', name: 'Dev Agent', label: '개발', defaultPort: 8777 },
  { id: 'research', name: 'Research Agent', label: '연구', defaultPort: 8780 },
  { id: 'video', name: 'Video Agent', label: '영상', defaultPort: 8790 },
] as const satisfies readonly KnownPlatform[];

export type PlatformId = (typeof PLATFORMS)[number]['id'];

/** 자기 소개(`GET /api/platforms/self`). 다른 플랫폼이 「그 포트에 뜬 것이 정말 그 제품인지」 확인할 때 부른다. */
export interface PlatformIdentity {
  readonly id: PlatformId;
  readonly name: string;
  readonly version: string;
  /**
   * 증명 값: 확인 호출이 nonce 를 주었고 이 인스턴스가 알림 파일을 썼을 때만 있다. 알림 토큰으로 만든
   * HMAC-SHA256(16진수 소문자 64자)이다. 묻는 쪽이 알림 파일의 토큰으로 맞춰 본다(`platform/peer-proof.ts`). 0.1.3 에서 더했다.
   * 알림 파일의 `proof` 칸(방식 이름)이나 `Announcement.proof`(그 칸이 있는가)와 이름만 같고 뜻이 다르다.
   */
  readonly proof?: string;
}

/** 전환 메뉴의 한 줄. 표의 모든 플랫폼이 한 줄씩 나온다. */
export interface PlatformStatus {
  readonly id: PlatformId;
  readonly name: string;
  readonly label: string;
  /** 이 응답을 준 플랫폼 자신 */
  readonly current: boolean;
  /** 떠 있고, 자기 소개의 id 가 맞았다. false 면 메뉴에서 고르지 못하게 한다. */
  readonly running: boolean;
  /**
   * 옮겨 갈 주소(늘 `http://127.0.0.1:<포트>/` 꼴). 떠 있지 않으면 null.
   *
   * 이 주소는 서버가 도는 PC 의 것이다. 화면은 `location.hostname` 이 `127.0.0.1` 또는 `localhost` 일 때만 전환을 켠다.
   * 그 밖(허용 호스트, 터널로 연 화면)에서는 브라우저 쪽 PC 의 127.0.0.1 로 가게 되므로 다른 플랫폼을 비활성으로 둔다.
   * `localhost` 로 열었으면 `http://localhost:<port>/` 로 옮겨도 된다.
   */
  readonly url: string | null;
  /** `url` 의 포트. 떠 있지 않으면 null. */
  readonly port: number | null;
  readonly version: string | null;
}

/** `GET /api/platforms` */
export interface PlatformsResponse {
  readonly platforms: readonly PlatformStatus[];
  /**
   * 이 인스턴스가 다른 플랫폼을 찾는가(`FORGESTEAD_PEERS` 가 꺼짐이 아니다). false 면 다른 제품은 떠 있어도 늘 꺼짐으로 나온다.
   * 화면은 이 값으로 「다른 플랫폼 찾기를 꺼 두었습니다」와 「다른 플랫폼이 꺼져 있습니다」를 구별한다.
   * 0.1.3 에서 더한 선택 칸이다. 0.1.3 서버는 늘 보내지만 0.1.2 서버의 응답에는 없다.
   * 그래서 `discovery === false` 일 때만 꺼진 것으로 보고, 없으면 켜짐으로 본다(`!discovery` 로 보지 않는다).
   */
  readonly discovery?: boolean;
}

/** 자기 소개 경로 */
export const PLATFORM_SELF_PATH = '/api/platforms/self';
/** 플랫폼 목록 경로 */
export const PLATFORMS_PATH = '/api/platforms';
