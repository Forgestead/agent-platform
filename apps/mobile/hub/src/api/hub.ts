/**
 * 허브 API 의 응답 모양. 관리 화면과 앞으로의 모바일 앱이 함께 쓴다. 이 파일은 아무것도 가져오지 않는다.
 */

/** QR 에 담는 값 */
export interface PairingQr {
  readonly v: 1;
  /** 폰이 붙을 허브 주소(밖 리스너). 밖 리스너가 꺼져 있으면 null */
  readonly hub: string | null;
  readonly code: string;
}

/** `POST /api/pairings` */
export interface PairingStarted {
  readonly qr: PairingQr;
  /** QR 그림(SVG). 밖 리스너가 꺼져 있으면 null */
  readonly svg: string | null;
  readonly expiresAt: number;
}

/** 관리 화면의 기기 한 줄 */
export interface DeviceView {
  readonly id: string;
  readonly name: string;
  readonly os: 'ios' | 'android' | 'other';
  readonly status: 'pending' | 'active';
  readonly verifyCode: string;
  readonly createdAt: number;
  readonly approvedAt: number | null;
  readonly lastSeenAt: number | null;
  /** 폰에서 푸시 알림을 켰다 */
  readonly push: boolean;
}

/** `GET /api/hub` */
export interface HubStatus {
  readonly version: string;
  /** 밖 리스너 주소(`http://…` 또는 `https://…`). 꺼져 있으면 null */
  readonly externalUrl: string | null;
  /** 밖 리스너에 대한 경고(평문 HTTP 를 사설망에 열었음 등). 없으면 null */
  readonly externalWarning: string | null;
  /** 허브 설정에서 푸시 알림을 켰다(`MOBILE_HUB_PUSH`) */
  readonly pushEnabled: boolean;
  readonly devices: readonly DeviceView[];
}

/** `POST /device/pair` 요청 */
export interface PairRequest {
  readonly code: string;
  readonly name: string;
  readonly os: 'ios' | 'android' | 'other';
  /** Ed25519 공개 키 32바이트의 base64url */
  readonly publicKey: string;
}

/** `POST /device/pair` 응답 */
export interface PairResponse {
  readonly deviceId: string;
  readonly verifyCode: string;
}

/** `GET /device/pair/status` */
export interface PairStatus {
  readonly status: 'pending' | 'active';
  /** 이 기기의 푸시 토큰을 허브가 갖고 있다(알림이 켜져 있다) */
  readonly push: boolean;
}

/** `GET /device/platforms` 의 한 줄 */
export interface DevicePlatform {
  readonly id: 'dev' | 'research' | 'video';
  readonly name: string;
  readonly label: string;
  readonly running: boolean;
  readonly version: string | null;
}

export interface DevicePlatforms {
  readonly platforms: readonly DevicePlatform[];
}

/** `PUT /device/push` 요청 */
export interface PushRegister {
  /** Expo 푸시 토큰(`ExponentPushToken[…]`) */
  readonly token: string;
}

/** `PUT`, `DELETE /device/push` 응답 */
export interface PushState {
  readonly enabled: boolean;
}

/** 푸시 알림의 `data`. 앱이 알림을 눌렀을 때 읽는다. dev 는 확인 대기, research, video 는 작업 화면 */
export type PushData =
  | { readonly screen: 'confirm' }
  | { readonly screen: 'activity'; readonly platform: 'research' | 'video' };
