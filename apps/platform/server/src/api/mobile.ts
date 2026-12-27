/**
 * 모바일 연동의 요청과 응답 모양. 「모바일 연동」 화면(`web/`)과 폰 웹앱(`phone/`)이 함께 쓴다. 이 파일은 아무것도 가져오지 않는다.
 */

export type HubPlatformId = 'dev' | 'research' | 'video';
export type DeviceOs = 'ios' | 'android' | 'other';

/** `POST /api/mobile/pairings` */
export interface PairingStarted {
  /** 폰에 치는 코드(8자) */
  readonly code: string;
  /** 폰이 여는 주소(코드가 `#pair=` 로 붙어 있다). 웹앱 주소를 정하지 않았으면 null */
  readonly url: string | null;
  /** 그 주소의 QR 그림(SVG) */
  readonly svg: string | null;
  readonly expiresAt: number;
}

/** 마지막으로 보낸 푸시의 결과. 푸시 서비스가 받은 것까지만 안다(폰에 떴는지는 모른다) */
export interface LastPush {
  readonly at: number;
  /** 보내지 못한 이유. 보냈으면 null */
  readonly error: string | null;
}

/** 화면의 기기 한 줄 */
export interface DeviceView {
  readonly id: string;
  readonly name: string;
  readonly os: DeviceOs;
  readonly status: 'pending' | 'active';
  readonly verifyCode: string;
  readonly createdAt: number;
  readonly approvedAt: number | null;
  readonly lastSeenAt: number | null;
  /** 폰에서 알림을 켰다 */
  readonly push: boolean;
  readonly lastPush: LastPush | null;
  /** 폰에서 본인 확인(패스키)을 등록했다 */
  readonly passkey: boolean;
}

/** `GET /api/mobile`(「모바일 연동」 화면) */
export interface MobileStatus {
  /** 폰이 여는 웹앱 주소. 정하지 않았으면 null */
  readonly publicUrl: string | null;
  /** 폰이 붙는 문을 열지 못한 까닭. 열었으면 null */
  readonly problem: string | null;
  readonly confirmRequired: boolean;
  /** 웹앱 빌드가 있다(없으면 폰에서 열리지 않는다) */
  readonly appBuilt: boolean;
  /** 폰에 보이는 플랫폼(설치된 것) */
  readonly platforms: readonly DevicePlatform[];
  readonly devices: readonly DeviceView[];
}

/** `PATCH /api/mobile/settings`. 준 칸만 바꾼다 */
export interface SettingsPatch {
  readonly publicUrl?: string | null;
  readonly confirmRequired?: boolean;
}

/** `POST /api/mobile/tailscale`(화면의 「Tailscale 로 연결」) */
export type TailscaleResult =
  | { readonly ok: true; readonly publicUrl: string; readonly result: string }
  /** `link` 가 있으면 사람이 그 주소를 열어 허락한 뒤 다시 누른다 */
  | { readonly ok: false; readonly result: string; readonly link?: string };

/** 폰에서 열리기까지의 단계: 설치, 로그인과 연결, HTTPS 인증서, 이 PC 의 주소, 폰의 Tailscale */
export type TailscaleStepId = 'install' | 'login' | 'https' | 'address' | 'phone';

export interface TailscaleStep {
  readonly id: TailscaleStepId;
  /** `todo` 는 사람이 할 일이 있다. `waiting` 은 앞 단계가 끝나야 볼 수 있다 */
  readonly state: 'ok' | 'todo' | 'waiting';
  /** 지금 상태나 할 일 */
  readonly detail?: string;
  readonly link?: string;
}

export interface TailscaleLogLine {
  readonly at: number;
  readonly text: string;
  readonly error: boolean;
}

/** 테일넷에 들어온 기기. 폰 등록(`DeviceView`)과는 다른 목록이다 */
export interface TailscaleDevice {
  readonly name: string;
  /** `macOS`, `iOS`, `android` 따위 */
  readonly os: string;
  readonly online: boolean;
  /** 이 PC */
  readonly self: boolean;
}

/** `GET /api/mobile/tailscale` */
export interface TailscaleView {
  /** 이 PC 에 로그인된 Tailscale 계정. 폰도 같은 계정이어야 한다 */
  readonly account: string | null;
  readonly devices: readonly TailscaleDevice[];
  readonly steps: readonly TailscaleStep[];
  /** Tailscale 이 스스로 알리는 문제 */
  readonly health: readonly string[];
  /** 연결 기록. 오래된 것부터 */
  readonly log: readonly TailscaleLogLine[];
}

/** `POST /device/pair` 요청 */
export interface PairRequest {
  readonly code: string;
  readonly name: string;
  readonly os: DeviceOs;
  /** Ed25519 공개 키 32바이트의 base64url */
  readonly publicKey: string;
}

/** `POST /device/pair` 응답 */
export interface PairResponse {
  readonly deviceId: string;
  readonly verifyCode: string;
}

/** 푸시 알림의 종류: 확인할 일, 끝난 작업, 오류와 안내 */
export type PushKind = 'confirm' | 'done' | 'note';

/** `GET /device/pair/status` */
export interface PairStatus {
  readonly status: 'pending' | 'active';
  readonly name: string;
  readonly push: boolean;
  readonly passkey: boolean;
  /** 상태를 바꾸는 요청에 본인 확인이 필요하다 */
  readonly confirmRequired: boolean;
  /** 웹 푸시 구독에 쓰는 공개 키. */
  readonly pushKey: string;
  /** 이 폰에서 끈 알림 종류 */
  readonly pushMuted: readonly PushKind[];
}

/** `GET /device/platforms` 의 한 줄 */
export interface DevicePlatform {
  readonly id: HubPlatformId;
  readonly name: string;
  readonly label: string;
  readonly running: boolean;
  readonly version: string | null;
}

export interface DevicePlatforms {
  /** 설치된 플랫폼만. 지금 꺼져 있으면 `running` 이 false */
  readonly platforms: readonly DevicePlatform[];
}

/**
 * `GET /device/overview`: 플랫폼이 틀에 알린 상태에서 모바일이 쓰는 것. 어느 플랫폼이 켜져 있든 같은 모양이다.
 * 사용량은 약속(`packages/contract/src/status.ts` 의 `Usage`)과 같은 모양이다.
 */
export interface DeviceOverview {
  /** Forgestead 의 버전 */
  readonly version: string;
  /** 플랫폼마다 확인할 일의 수. 꺼져 있거나 읽지 못한 플랫폼은 없다 */
  readonly turns: Readonly<Partial<Record<HubPlatformId, number>>>;
  /** 홈에 보일 것. 플랫폼이 알린 상태 그대로이고, `href` 는 그 플랫폼 PC 화면의 주소다 */
  readonly home: Readonly<Partial<Record<HubPlatformId, DeviceHome>>>;
  /** Claude 구독 사용량. 아는 플랫폼이 없으면 null */
  readonly usage: {
    readonly at: string;
    readonly windows: readonly { readonly id: '5h' | '7d'; readonly percent: number; readonly resetsAt: string | null }[];
  } | null;
}

/** 상태 약속(`packages/contract/src/status.ts`)에서 모바일의 홈이 그리는 칸 */
export interface DeviceHome {
  /** 확인할 일 */
  readonly turns: readonly (DeviceItem & { readonly ask: string; readonly place: string | null })[];
  /** 끝나지 않은 프로젝트. 이 칸이 없는 옛 플랫폼은 빈 목록 */
  readonly projects: readonly (DeviceItem & {
    readonly steps: readonly string[];
    readonly step: number | null;
    readonly now: string | null;
    readonly next: { readonly text: string; readonly mine: boolean } | null;
  })[];
  readonly jobs: readonly (DeviceItem & { readonly state: 'running' | 'queued'; readonly place: string | null })[];
  /** 최근에 끝난 작업(실패도) */
  readonly done: readonly (DeviceItem & { readonly failed: boolean })[];
}

export interface DeviceItem {
  readonly id: string;
  readonly title: string;
  readonly href: string;
  /** ISO 8601 */
  readonly at: string;
}

/** `PUT /device/push` 요청(브라우저 `PushSubscription.toJSON()` 에서 쓰는 칸) */
export interface PushRegister {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

/** `PUT /device/push/muted` 요청과 응답: 이 폰에서 끌 알림 종류 전체 */
export interface PushMuted {
  readonly muted: readonly PushKind[];
}

/** `PUT`, `DELETE /device/push` 응답 */
export interface PushState {
  readonly enabled: boolean;
}

/** 푸시 알림의 내용. 웹앱의 서비스 워커(`phone/public/sw.js`)가 읽는다 */
export interface PushPayload {
  readonly title: string;
  readonly body: string;
  /** 알림을 눌렀을 때 열 웹앱 안의 주소(`/#/…`) */
  readonly url: string;
  /** 같은 이름의 앞 알림을 갈아 끼운다 */
  readonly tag: string;
  /** 알림의 아이콘(웹앱 안의 경로). 없으면 앱 아이콘. iPhone 은 늘 앱 아이콘을 보인다 */
  readonly icon?: string;
}
